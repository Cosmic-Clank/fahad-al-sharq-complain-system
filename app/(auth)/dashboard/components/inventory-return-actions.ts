"use server";

// Technician returns: items go from a technician's own stock (EmployeeInventory) back to the warehouse
// (Inventory.quantity). See lib/inventory-return.ts for the model and docs/ARCHITECTURE.md ("Technician returns").
//
//  - The technician creates a PENDING return. Their stock is NOT reserved or moved: they may still use it on
//    complaints, and confirming re-checks what they hold (refused if it is no longer enough).
//  - The warehouse (ADMIN / INVENTORY_MANAGER) confirms (all items or none) or rejects it, or records a return
//    directly for a technician (created RECEIVED).
//  - Confirming moves only the ACCEPTED quantity (<= handed over): it leaves the technician's stock and enters the
//    warehouse, with conditional updates in one transaction, so stock can never go negative and two approvers can't
//    both confirm. What was not accepted (e.g. damaged) simply stays in the technician's own stock; nothing is written off.

import { z } from "zod";
import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import type { Prisma } from "@/app/generated/prisma";
import { logActivity } from "@/lib/activity-log";
import { requireRole, type Actor } from "@/lib/authz";
import { notify } from "@/lib/notifications";
import { checkLowStock } from "@/lib/low-stock";
import { lockInventoryItems } from "@/lib/inventory-lock";
import { LIST_PAGE_CAP, MAX_EXPORT_ROWS_XLSX } from "@/lib/inventory-export";
import { formatQty, isValidQtyForUnit, QTY_EPSILON, type UnitRef, UNIT_SELECT, type UnitSource, unitRef } from "@/lib/inventory-units";
import {
	EMPLOYEE_RETURNS_PATH,
	RETURN_MESSAGES as M,
	confirmReturnSchema,
	createReturnSchema,
	directReturnSchema,
	rejectReturnSchema,
	returnsPathForRole,
	type CreateReturnInput,
	type DirectReturnInput,
} from "@/lib/inventory-return";

const APPROVER_ROLES = ["ADMIN", "INVENTORY_MANAGER"] as const;
const TX_OPTIONS = { maxWait: 5000, timeout: 15000 } as const;

export type ReturnResult = { success: true; message: string; returnId?: number } | { success: false; message: string };

/** Thrown inside a transaction to roll it back with a message for the user. */
class ReturnError extends Error {}

function firstZodMessage(error: z.ZodError): string {
	return error.issues[0]?.message ?? "Please check the form and try again.";
}

function revalidateReturns() {
	revalidatePath("/dashboard/admin/inventory/returns");
	revalidatePath("/dashboard/inventory_manager/returns");
	revalidatePath(EMPLOYEE_RETURNS_PATH);
	revalidatePath("/dashboard/employee/my-inventory");
	// stock levels / transactions changed
	revalidatePath("/dashboard/admin/inventory");
	revalidatePath("/dashboard/inventory_manager");
	revalidatePath("/dashboard/admin/inventory/transactions");
	revalidatePath("/dashboard/inventory_manager/transactions");
}

type ItemRow = { id: number; inventoryId: number; quantity: number; inventory: { itemName: string } & UnitSource };

/**
 * The stock movement of a confirmed return, inside the caller's transaction: the ACCEPTED quantity of each item leaves
 * the technician's stock (conditional on still holding it) and enters the warehouse; the not-accepted remainder stays with
 * the technician. Each item records what was accepted and one RETURN transaction per item that moved is written. Throws
 * ReturnError when the technician no longer holds enough of an item (the caller's transaction rolls back, including its
 * claim of the return).
 */
async function moveReturnStock(
	tx: Prisma.TransactionClient,
	ret: { id: number; employeeId: number },
	items: ItemRow[],
	accepted: Map<number, number>,
	actor: Actor,
	technicianName: string,
	extra: { direct: boolean; note: string | null },
) {
	const moving = items.filter((i) => (accepted.get(i.inventoryId) ?? 0) > QTY_EPSILON);
	const taken = await Promise.all(
		moving.map((item) =>
			tx.employeeInventory.updateMany({
				where: { employeeId: ret.employeeId, inventoryId: item.inventoryId, quantity: { gte: accepted.get(item.inventoryId)! - QTY_EPSILON } },
				data: { quantity: { decrement: accepted.get(item.inventoryId)! } },
			}),
		),
	);
	if (taken.some((t) => t.count !== 1)) {
		const rows = await tx.employeeInventory.findMany({ where: { employeeId: ret.employeeId, inventoryId: { in: moving.map((i) => i.inventoryId) } }, select: { inventoryId: true, quantity: true } });
		const held = new Map(rows.map((r) => [r.inventoryId, r.quantity]));
		// rows were not changed for the short items (conditional update); the others were decremented but roll back with the throw
		const list = moving
			.filter((_, i) => taken[i].count !== 1)
			.map((item) => `${item.inventory.itemName} (holds ${formatQty(Math.max(0, held.get(item.inventoryId) ?? 0), item.inventory)}, accepting ${formatQty(accepted.get(item.inventoryId)!, item.inventory)})`)
			.join("; ");
		throw new ReturnError(`The technician no longer holds enough to receive this return: ${list}. Nothing was changed.`);
	}

	await Promise.all(moving.map((i) => tx.inventory.update({ where: { id: i.inventoryId }, data: { quantity: { increment: accepted.get(i.inventoryId)! } } })));
	await Promise.all(items.map((i) => tx.inventoryReturnItem.update({ where: { id: i.id }, data: { quantityReceived: accepted.get(i.inventoryId) ?? 0 } })));

	await tx.inventoryTransaction.createMany({
		data: moving.map((i) => {
			const got = accepted.get(i.inventoryId) ?? 0;
			const shortfall = i.quantity - got;
			const parts = [
				`Return #${ret.id} from ${technicianName}${extra.direct ? " (recorded at the counter)" : ""}, received by ${actor.name}`,
				shortfall > QTY_EPSILON ? `${formatQty(got, i.inventory)} accepted of ${formatQty(i.quantity, i.inventory)} handed back (${formatQty(shortfall, i.inventory)} not accepted, stays with the technician)` : null,
				extra.note ? `Note: ${extra.note}` : null,
			];
			return {
				inventoryId: i.inventoryId,
				quantity: got,
				transactionType: "RETURN" as const,
				notes: parts.filter(Boolean).join(". "),
				employeeId: ret.employeeId,
				recordedByName: actor.name,
				returnId: ret.id,
			};
		}),
	});
}

/** "4 m of Cable accepted (the rest stays in your stock)" per item, for the technician's notification. */
function acceptedSummary<T extends { quantity: number; inventory: { itemName: string } & UnitSource }>(items: T[], accepted: Map<number, number>, inventoryIdOf: (i: T) => number): string {
	const parts = items.map((i) => {
		const got = accepted.get(inventoryIdOf(i)) ?? 0;
		return `${formatQty(got, i.inventory)} of ${i.inventory.itemName}${got < i.quantity - QTY_EPSILON ? ` (of ${formatQty(i.quantity, i.inventory)} handed back)` : ""}`;
	});
	const partial = items.some((i) => (accepted.get(inventoryIdOf(i)) ?? 0) < i.quantity - QTY_EPSILON);
	return `${parts.join(", ")}${partial ? ". What was not accepted stays in your stock" : ""}`;
}

function itemsSummary(items: { quantity: number; inventory: { itemName: string } & UnitSource }[]): string {
	if (items.length === 1) return `${formatQty(items[0].quantity, items[0].inventory)} of ${items[0].inventory.itemName}`;
	return `${items.length} items`;
}

// ───────────────────────────── Technician ─────────────────────────────

/** What the technician can still return per item: what they hold minus what is already in their other pending returns. */
export async function getMyReturnableStock() {
	const actor = await requireRole(["EMPLOYEE"]);
	if (!actor) return [];
	const [stock, pending] = await Promise.all([
		prisma.employeeInventory.findMany({
			where: { employeeId: actor.id, quantity: { gt: QTY_EPSILON } },
			include: { inventory: { select: { itemName: true, itemCode: true, ...UNIT_SELECT, imageUrl: true } } },
			orderBy: { updatedAt: "desc" },
		}),
		prisma.inventoryReturnItem.findMany({ where: { inventoryReturn: { employeeId: actor.id, status: "PENDING" } }, select: { inventoryId: true, quantity: true } }),
	]);
	const pendingBy = new Map<number, number>();
	for (const p of pending) pendingBy.set(p.inventoryId, (pendingBy.get(p.inventoryId) ?? 0) + p.quantity);
	return stock.map((s) => {
		const inPending = pendingBy.get(s.inventoryId) ?? 0;
		return {
			inventoryId: s.inventoryId,
			itemName: s.inventory.itemName,
			itemCode: s.inventory.itemCode,
			unit: unitRef(s.inventory),
			imageUrl: s.inventory.imageUrl,
			held: s.quantity,
			inPendingReturns: inPending,
			returnable: Math.max(0, s.quantity - inPending),
		};
	});
}

/** The logged-in technician's own returns, newest first. */
export async function getMyInventoryReturns() {
	const actor = await requireRole(["EMPLOYEE"]);
	if (!actor) return [];
	return prisma.inventoryReturn.findMany({
		where: { employeeId: actor.id },
		include: {
			items: { include: { inventory: { select: { itemName: true, itemCode: true, ...UNIT_SELECT } } }, orderBy: { id: "asc" } },
			decidedBy: { select: { fullName: true } },
			recordedBy: { select: { fullName: true } },
		},
		orderBy: { createdAt: "desc" },
	});
}

/** Inside a transaction: locks the items, re-reads their unit and refuses a quantity the CURRENT unit doesn't allow. */
async function assertQuantitiesFitUnits(tx: Prisma.TransactionClient, lines: { inventoryId: number; quantity: number }[]) {
	const ids = lines.map((l) => l.inventoryId);
	await lockInventoryItems(tx, ids);
	const fresh = new Map((await tx.inventory.findMany({ where: { id: { in: ids } }, select: { id: true, ...UNIT_SELECT } })).map((i) => [i.id, i]));
	for (const line of lines) {
		const item = fresh.get(line.inventoryId);
		if (!item) throw new ReturnError(M.itemNotFound);
		if (!isValidQtyForUnit(line.quantity, item)) throw new ReturnError(M.wholeNumber);
	}
}

/**
 * The technician hands items from their own stock back to the warehouse: creates a PENDING return, nothing moves
 * until the warehouse confirms. The check against their stock here is early feedback — confirming re-checks atomically.
 */
export async function createInventoryReturn(input: CreateReturnInput): Promise<ReturnResult> {
	const actor = await requireRole(["EMPLOYEE"]);
	if (!actor) return { success: false, message: M.unauthorized };
	try {
		const data = createReturnSchema.parse(input);
		const ids = data.lines.map((l) => l.inventoryId);
		if (new Set(ids).size !== ids.length) return { success: false, message: M.duplicateItem };

		const [stock, pending, items] = await Promise.all([
			prisma.employeeInventory.findMany({ where: { employeeId: actor.id, inventoryId: { in: ids } }, select: { inventoryId: true, quantity: true } }),
			prisma.inventoryReturnItem.findMany({ where: { inventoryId: { in: ids }, inventoryReturn: { employeeId: actor.id, status: "PENDING" } }, select: { inventoryId: true, quantity: true } }),
			prisma.inventory.findMany({ where: { id: { in: ids } }, select: { id: true, itemName: true, ...UNIT_SELECT } }),
		]);
		const held = new Map(stock.map((s) => [s.inventoryId, s.quantity]));
		const inPending = new Map<number, number>();
		for (const p of pending) inPending.set(p.inventoryId, (inPending.get(p.inventoryId) ?? 0) + p.quantity);
		const itemById = new Map(items.map((i) => [i.id, i]));

		const short: string[] = [];
		for (const line of data.lines) {
			const item = itemById.get(line.inventoryId);
			if (!item) return { success: false, message: M.itemNotFound };
			if (!isValidQtyForUnit(line.quantity, item)) return { success: false, message: M.wholeNumber };
			const can = Math.max(0, (held.get(line.inventoryId) ?? 0) - (inPending.get(line.inventoryId) ?? 0));
			if (line.quantity > can + QTY_EPSILON) short.push(`${item.itemName} (you can return ${formatQty(can, item)})`);
		}
		if (short.length) return { success: false, message: `Not enough in your stock to return: ${short.join("; ")}.` };

		const reason = data.reason?.trim() || null;
		const created = await prisma.$transaction(async (tx) => {
			// Lock the items and check the quantities against their CURRENT unit (an item switched to a whole-number unit
			// a moment ago must not get a part-quantity return; the unit change waits for this transaction otherwise)
			await assertQuantitiesFitUnits(tx, data.lines);
			return tx.inventoryReturn.create({
				data: { employeeId: actor.id, reason, items: { create: data.lines.map((l) => ({ inventoryId: l.inventoryId, quantity: l.quantity })) } },
				include: { items: { include: { inventory: { select: { itemName: true, ...UNIT_SELECT } } } } },
			});
		}, TX_OPTIONS);

		await logActivity({
			actorId: actor.id,
			targetUserId: actor.id,
			action: "INVENTORY_RETURN_CREATE",
			entityType: "InventoryReturn",
			entityId: created.id,
			details: `${actor.name} sent return #${created.id} to the warehouse: ${created.items.map((i) => `${formatQty(i.quantity, i.inventory)} of "${i.inventory.itemName}"`).join(", ")}${reason ? ` (${reason})` : ""}`,
		});
		// notify() never throws
		await notify({
			roles: ["ADMIN", "INVENTORY_MANAGER"],
			type: "INVENTORY_RETURN",
			title: `Item return from ${actor.name}`,
			message: `${actor.name} wants to return ${itemsSummary(created.items)} to the warehouse`,
			link: returnsPathForRole,
		});
		revalidateReturns();
		return { success: true, message: M.created, returnId: created.id };
	} catch (error) {
		if (error instanceof z.ZodError) return { success: false, message: firstZodMessage(error) };
		if (error instanceof ReturnError) return { success: false, message: error.message };
		console.error("Error creating inventory return:", error);
		return { success: false, message: M.createFailed };
	}
}

/** The technician withdraws their own return while it is still pending. */
export async function cancelInventoryReturn(returnId: number): Promise<ReturnResult> {
	const actor = await requireRole(["EMPLOYEE"]);
	if (!actor) return { success: false, message: M.unauthorized };
	if (!z.number().int().positive().safeParse(returnId).success) return { success: false, message: M.notFound };
	try {
		const own = await prisma.inventoryReturn.findFirst({ where: { id: returnId, employeeId: actor.id }, select: { id: true } });
		if (!own) return { success: false, message: M.notFound };
		const claimed = await prisma.inventoryReturn.updateMany({ where: { id: returnId, employeeId: actor.id, status: "PENDING" }, data: { status: "CANCELLED", decidedAt: new Date() } });
		if (claimed.count !== 1) return { success: false, message: M.notPending };
		await logActivity({ actorId: actor.id, targetUserId: actor.id, action: "INVENTORY_RETURN_CANCEL", entityType: "InventoryReturn", entityId: returnId, details: `${actor.name} cancelled return #${returnId}` });
		revalidateReturns();
		return { success: true, message: M.cancelled };
	} catch (error) {
		console.error("Error cancelling inventory return:", error);
		return { success: false, message: M.cancelFailed };
	}
}

// ───────────────────────────── Warehouse ─────────────────────────────

const RETURN_LIST_INCLUDE = {
	items: { include: { inventory: { select: { itemName: true, itemCode: true, ...UNIT_SELECT } } }, orderBy: { id: "asc" as const } },
	employee: { select: { id: true, fullName: true, username: true } },
	decidedBy: { select: { fullName: true } },
	recordedBy: { select: { fullName: true } },
};

/**
 * Returns (any technician), newest first — never unbounded: the newest `rowCap` returns plus every PENDING one (the
 * warehouse must always see what is waiting). `total` = returns that exist. Approvers only.
 */
export async function getInventoryReturnList(rowCap: number = LIST_PAGE_CAP) {
	if (!(await requireRole([...APPROVER_ROLES]))) return { rows: [], total: 0 };
	const cap = Number.isFinite(rowCap) ? Math.min(Math.max(1, Math.floor(rowCap)), MAX_EXPORT_ROWS_XLSX) : LIST_PAGE_CAP;
	const [newest, pending, total] = await Promise.all([
		prisma.inventoryReturn.findMany({ include: RETURN_LIST_INCLUDE, orderBy: { createdAt: "desc" }, take: cap }),
		prisma.inventoryReturn.findMany({ where: { status: "PENDING" }, include: RETURN_LIST_INCLUDE, orderBy: { createdAt: "desc" } }),
		prisma.inventoryReturn.count(),
	]);
	const byId = new Map([...newest, ...pending].map((r) => [r.id, r]));
	const rows = [...byId.values()].sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime() || y.id - x.id);
	return { rows, total };
}

/** The returns the warehouse pages show, newest first (see getInventoryReturnList). Approvers only. */
export async function getAllInventoryReturns() {
	return (await getInventoryReturnList()).rows;
}

/** Technicians that hold stock and what they hold (for recording a return at the counter). Approvers only. */
export async function getTechniciansWithStock() {
	if (!(await requireRole([...APPROVER_ROLES]))) return [];
	const rows = await prisma.employeeInventory.findMany({
		where: { quantity: { gt: QTY_EPSILON }, employee: { role: "EMPLOYEE" } },
		include: { employee: { select: { id: true, fullName: true, username: true } }, inventory: { select: { itemName: true, itemCode: true, ...UNIT_SELECT } } },
		orderBy: { updatedAt: "desc" },
	});
	const byEmployee = new Map<number, { id: number; fullName: string; username: string; items: { inventoryId: number; itemName: string; itemCode: string | null; unit: UnitRef; held: number }[] }>();
	for (const r of rows) {
		const e = byEmployee.get(r.employeeId) ?? { id: r.employee.id, fullName: r.employee.fullName, username: r.employee.username, items: [] };
		e.items.push({ inventoryId: r.inventoryId, itemName: r.inventory.itemName, itemCode: r.inventory.itemCode, unit: unitRef(r.inventory), held: r.quantity });
		byEmployee.set(r.employeeId, e);
	}
	return [...byEmployee.values()].sort((a, b) => a.fullName.localeCompare(b.fullName));
}

type ConfirmInput = z.input<typeof confirmReturnSchema>;

/**
 * Confirm a pending return: all items or none, in one transaction. The warehouse may accept less than was handed back
 * (damaged, …) per item. Refused (nothing changed) if the technician no longer holds enough of any item.
 */
export async function confirmInventoryReturn(input: ConfirmInput): Promise<ReturnResult> {
	const actor = await requireRole([...APPROVER_ROLES]);
	if (!actor) return { success: false, message: M.approversOnly };
	try {
		const data = confirmReturnSchema.parse(input);
		const note = data.note?.trim() || null;

		const done = await prisma.$transaction(async (tx) => {
			const ret = await tx.inventoryReturn.findUnique({
				where: { id: data.returnId },
				include: { items: { include: { inventory: { select: { itemName: true, ...UNIT_SELECT } } }, orderBy: { id: "asc" } }, employee: { select: { fullName: true } } },
			});
			if (!ret) throw new ReturnError(M.notFound);
			if (ret.status !== "PENDING") throw new ReturnError(M.notPending);
			if (ret.items.length === 0) throw new ReturnError(M.notFound);

			// What the warehouse accepts per item (default: everything handed back)
			const wanted = new Map((data.received ?? []).map((r) => [r.inventoryId, r.quantity]));
			const accepted = new Map<number, number>();
			for (const item of ret.items) {
				const q = wanted.has(item.inventoryId) ? wanted.get(item.inventoryId)! : item.quantity;
				if (q < 0 || q > item.quantity + QTY_EPSILON) throw new ReturnError(M.receivedRange);
				if (!isValidQtyForUnit(q, item.inventory)) throw new ReturnError(M.wholeNumber);
				accepted.set(item.inventoryId, Math.min(q, item.quantity));
			}
			if (![...accepted.values()].some((q) => q > QTY_EPSILON)) throw new ReturnError(M.nothingReceived);

			const claimed = await tx.inventoryReturn.updateMany({
				where: { id: ret.id, status: "PENDING" },
				data: { status: "RECEIVED", decidedById: actor.id, decidedAt: new Date(), decisionNote: note },
			});
			if (claimed.count !== 1) throw new ReturnError(M.notPending); // decided meanwhile

			await moveReturnStock(tx, ret, ret.items, accepted, actor, ret.employee.fullName, { direct: false, note });
			return { ret, accepted };
		}, TX_OPTIONS);

		const { ret, accepted } = done;
		const detail = ret.items
			.map((i) => {
				const got = accepted.get(i.inventoryId) ?? 0;
				return `${formatQty(got, i.inventory)}${got < i.quantity - QTY_EPSILON ? ` of ${formatQty(i.quantity, i.inventory)}` : ""} "${i.inventory.itemName}"`;
			})
			.join(", ");
		await logActivity({
			actorId: actor.id,
			targetUserId: ret.employeeId,
			action: "INVENTORY_RETURN_CONFIRM",
			entityType: "InventoryReturn",
			entityId: ret.id,
			details: `${actor.name} received return #${ret.id} from ${ret.employee.fullName}: ${detail}${note ? ` (${note})` : ""}`,
		});
		await checkLowStock(ret.items.filter((i) => (accepted.get(i.inventoryId) ?? 0) > QTY_EPSILON).map((i) => i.inventoryId));
		await notify({ userIds: [ret.employeeId], type: "INVENTORY_RETURN", title: "Your return was received", message: `The warehouse accepted ${acceptedSummary(ret.items, accepted, (i) => i.inventoryId)}`, link: EMPLOYEE_RETURNS_PATH });
		revalidateReturns();
		return { success: true, message: M.received, returnId: ret.id };
	} catch (error) {
		if (error instanceof z.ZodError) return { success: false, message: firstZodMessage(error) };
		if (error instanceof ReturnError) return { success: false, message: error.message };
		console.error("Error confirming inventory return:", error);
		return { success: false, message: M.confirmFailed };
	}
}

/** Reject a pending return (nothing moves). The reason is kept on the return and shown to the technician. */
export async function rejectInventoryReturn(input: z.input<typeof rejectReturnSchema>): Promise<ReturnResult> {
	const actor = await requireRole([...APPROVER_ROLES]);
	if (!actor) return { success: false, message: M.approversOnly };
	try {
		const data = rejectReturnSchema.parse(input);
		const reason = data.reason?.trim() || null;
		const ret = await prisma.inventoryReturn.findUnique({
			where: { id: data.returnId },
			include: { items: { include: { inventory: { select: { itemName: true, ...UNIT_SELECT } } } }, employee: { select: { fullName: true } } },
		});
		if (!ret) return { success: false, message: M.notFound };
		const claimed = await prisma.inventoryReturn.updateMany({
			where: { id: ret.id, status: "PENDING" },
			data: { status: "REJECTED", decidedById: actor.id, decidedAt: new Date(), decisionNote: reason },
		});
		if (claimed.count !== 1) return { success: false, message: M.notPending };

		await logActivity({
			actorId: actor.id,
			targetUserId: ret.employeeId,
			action: "INVENTORY_RETURN_REJECT",
			entityType: "InventoryReturn",
			entityId: ret.id,
			details: `${actor.name} rejected return #${ret.id} from ${ret.employee.fullName}${reason ? `: ${reason}` : ""}`,
		});
		await notify({
			userIds: [ret.employeeId],
			type: "INVENTORY_RETURN",
			title: "Your return was rejected",
			message: `The warehouse rejected your return of ${itemsSummary(ret.items)}${reason ? `: ${reason}` : ""}`,
			link: EMPLOYEE_RETURNS_PATH,
		});
		revalidateReturns();
		return { success: true, message: M.rejected, returnId: ret.id };
	} catch (error) {
		if (error instanceof z.ZodError) return { success: false, message: firstZodMessage(error) };
		console.error("Error rejecting inventory return:", error);
		return { success: false, message: M.rejectFailed };
	}
}

/**
 * Record a return on a technician's behalf (items handed back at the counter): created already RECEIVED, in full,
 * with the same stock rules as confirming a pending return (refused if the technician doesn't hold that much).
 */
export async function recordDirectInventoryReturn(input: DirectReturnInput): Promise<ReturnResult> {
	const actor = await requireRole([...APPROVER_ROLES]);
	if (!actor) return { success: false, message: M.approversOnly };
	try {
		const data = directReturnSchema.parse(input);
		const ids = data.lines.map((l) => l.inventoryId);
		if (new Set(ids).size !== ids.length) return { success: false, message: M.duplicateItem };

		const technician = await prisma.user.findFirst({ where: { id: data.employeeId, role: "EMPLOYEE" }, select: { id: true, fullName: true } });
		if (!technician) return { success: false, message: M.technicianNotFound };
		const items = await prisma.inventory.findMany({ where: { id: { in: ids } }, select: { id: true, ...UNIT_SELECT } });
		const unitById = new Map(items.map((i) => [i.id, i]));
		for (const line of data.lines) {
			if (!unitById.has(line.inventoryId)) return { success: false, message: M.itemNotFound };
			if (!isValidQtyForUnit(line.quantity, unitById.get(line.inventoryId))) return { success: false, message: M.wholeNumber };
		}
		const reason = data.reason?.trim() || null;

		const ret = await prisma.$transaction(async (tx) => {
			await assertQuantitiesFitUnits(tx, data.lines);
			const created = await tx.inventoryReturn.create({
				data: {
					employeeId: technician.id,
					status: "RECEIVED",
					reason,
					recordedById: actor.id,
					decidedById: actor.id,
					decidedAt: new Date(),
					items: { create: data.lines.map((l) => ({ inventoryId: l.inventoryId, quantity: l.quantity })) },
				},
				include: { items: { include: { inventory: { select: { itemName: true, ...UNIT_SELECT } } }, orderBy: { id: "asc" } } },
			});
			const accepted = new Map(created.items.map((i) => [i.inventoryId, i.quantity]));
			await moveReturnStock(tx, created, created.items, accepted, actor, technician.fullName, { direct: true, note: reason });
			return created;
		}, TX_OPTIONS);

		await logActivity({
			actorId: actor.id,
			targetUserId: technician.id,
			action: "INVENTORY_RETURN_DIRECT",
			entityType: "InventoryReturn",
			entityId: ret.id,
			details: `${actor.name} recorded return #${ret.id} for ${technician.fullName}: ${ret.items.map((i) => `${formatQty(i.quantity, i.inventory)} of "${i.inventory.itemName}"`).join(", ")}${reason ? ` (${reason})` : ""}`,
		});
		await checkLowStock(ids);
		revalidateReturns();
		return { success: true, message: M.recorded, returnId: ret.id };
	} catch (error) {
		if (error instanceof z.ZodError) return { success: false, message: firstZodMessage(error) };
		if (error instanceof ReturnError) return { success: false, message: error.message };
		console.error("Error recording inventory return:", error);
		return { success: false, message: M.recordFailed };
	}
}
