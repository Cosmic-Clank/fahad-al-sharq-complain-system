"use server";

import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { logActivity } from "@/lib/activity-log";
import { requireRole } from "@/lib/authz";
import { QTY_EPSILON, formatQty, WITH_UNIT } from "@/lib/inventory-units";
import { checkLowStock } from "@/lib/low-stock";
import type { Prisma } from "@/app/generated/prisma";
import { LINKED_BUILDING, withLinkedBuildingName } from "@/lib/building-link";
import { z } from "zod";
import { LIST_PAGE_CAP, MAX_EXPORT_ROWS_XLSX } from "@/lib/inventory-export";
import { buildRequestEntries } from "@/lib/inventory-request-groups";

const groupIdSchema = z.number().int().positive();

const APPROVER_ROLES = ["ADMIN", "INVENTORY_MANAGER"] as const;

export type ApprovalResult = { success: true; message: string } | { success: false; message: string };

const REQUEST_LINE_INCLUDE = {
	inventory: WITH_UNIT,
	employee: { select: { id: true, fullName: true, username: true } },
	approver: { select: { id: true, fullName: true, username: true } },
	/** The stock movement(s) the approval wrote (empty for pending/rejected requests and for approvals made before requests were linked) */
	movements: { select: { id: true, quantity: true, createdAt: true, transactionType: true }, orderBy: { id: "asc" } },
	/** Read only to show the building's CURRENT name (findLines puts it into buildingName) */
	building: LINKED_BUILDING,
} as const;

/**
 * The newest inventory request lines (one row per item line; lines of one request share `groupId`), newest first.
 * Never unbounded: the newest `rowCap` lines, PLUS every pending line (an approver must always see what is waiting),
 * PLUS the other lines of any multi-item request that was cut in the middle (its status is derived from all its lines).
 * `total` = requests that exist (a multi-item request counts once), `shown` = requests in `rows`.
 */
async function loadRequestLines(rowCap: number): Promise<{ rows: Awaited<ReturnType<typeof findLines>>; total: number; shown: number }> {
	const [newest, pending, ungrouped, groups] = await Promise.all([
		findLines({ orderBy: { createdAt: "desc" }, take: rowCap }),
		findLines({ where: { status: "PENDING" } }),
		prisma.inventoryRequest.count({ where: { groupId: null } }),
		prisma.inventoryRequestGroup.count(),
	]);
	const byId = new Map([...newest, ...pending].map((r) => [r.id, r]));
	const groupIds = [...new Set([...byId.values()].map((r) => r.groupId).filter((g): g is number => g !== null))];
	if (groupIds.length > 0) {
		const rest = await findLines({ where: { groupId: { in: groupIds }, id: { notIn: [...byId.keys()] } } });
		for (const r of rest) byId.set(r.id, r);
	}
	const rows = [...byId.values()].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id);
	return { rows, total: ungrouped + groups, shown: buildRequestEntries(rows).length };
}

/** One request line as the approver pages receive it (RequestFilterClient / RequestApprovalCard). */
export type InventoryRequestLine = Awaited<ReturnType<typeof findLines>>[number];

async function findLines(args: { where?: Prisma.InventoryRequestWhereInput; orderBy?: Prisma.InventoryRequestOrderByWithRelationInput; take?: number }) {
	const rows = await prisma.inventoryRequest.findMany({ ...args, include: REQUEST_LINE_INCLUDE, orderBy: args.orderBy ?? { createdAt: "desc" } });
	// buildingName = the linked building's current name (the stored text only for rows not linked: "" = stock, null = legacy)
	return rows.map(withLinkedBuildingName);
}

/** The request lines the approver pages show (see loadRequestLines: newest, all pending, whole requests) with how many requests there are. Approvers only. */
export async function getInventoryRequestList(rowCap: number = LIST_PAGE_CAP): Promise<{ rows: Awaited<ReturnType<typeof findLines>>; total: number; shown: number }> {
	if (!(await requireRole([...APPROVER_ROLES]))) return { rows: [], total: 0, shown: 0 };
	try {
		return await loadRequestLines(Number.isFinite(rowCap) ? Math.min(Math.max(1, Math.floor(rowCap)), MAX_EXPORT_ROWS_XLSX) : LIST_PAGE_CAP);
	} catch (error) {
		console.error("Error fetching inventory requests:", error);
		throw new Error("Failed to fetch inventory requests");
	}
}

/**
 * One request by id (the line itself, or every line of its multi-item request) for the `?request=<id>` view that the
 * stock-movement links open. Independent of the list cap (an old request still opens). Approvers only; [] when it does not exist.
 */
export async function getInventoryRequestFocus(requestId: number): Promise<Awaited<ReturnType<typeof findLines>>> {
	if (!(await requireRole([...APPROVER_ROLES]))) return [];
	if (!Number.isInteger(requestId) || requestId <= 0 || requestId > 2147483647) return [];
	const line = await prisma.inventoryRequest.findUnique({ where: { id: requestId }, select: { id: true, groupId: true } });
	if (!line) return [];
	const rows = await findLines({ where: line.groupId === null ? { id: line.id } : { groupId: line.groupId } });
	return rows.sort((a, b) => a.id - b.id);
}

/** Request lines for the approver pages, newest first (see getInventoryRequestList; the row type other components use). Approvers only. */
export async function getAllInventoryRequests() {
	return (await getInventoryRequestList()).rows;
}

function revalidateRequests() {
	revalidatePath("/dashboard/inventory_manager/employees/requests");
	revalidatePath("/dashboard/admin/inventory/requests");
	revalidatePath("/dashboard/employee/inventory");
	revalidatePath("/dashboard/employee/my-inventory");
	// stock levels changed
	revalidatePath("/dashboard/inventory_manager");
	revalidatePath("/dashboard/admin/inventory");
}

class InsufficientStockError extends Error {}

type Actor = { id: number; name: string };
type LineRequest = Prisma.InventoryRequestGetPayload<{ include: { inventory: { select: { itemName: true } }; employee: { select: { fullName: true } } } }>;

/**
 * Approve one request line inside a transaction: claim it (only while PENDING), take the quantity
 * from store stock (only while enough remains) and give it to the employee. Throws
 * InsufficientStockError when stock is short, so the caller's transaction rolls back (including the claim).
 */
async function approveLineInTx(tx: Prisma.TransactionClient, requestId: number, actor: Actor): Promise<{ ok: true; request: LineRequest } | { ok: false; message: string }> {
	const request = await tx.inventoryRequest.findUnique({
		where: { id: requestId },
		include: { inventory: { select: { itemName: true } }, employee: { select: { fullName: true } } },
	});
	if (!request) return { ok: false, message: "Inventory request not found." };

	const claimed = await tx.inventoryRequest.updateMany({
		where: { id: requestId, status: "PENDING" },
		data: { status: "APPROVED", approvedBy: actor.id, approvedAt: new Date() },
	});
	if (claimed.count !== 1) return { ok: false, message: "Only pending requests can be approved or rejected." };

	const taken = await tx.inventory.updateMany({
		where: { id: request.inventoryId, quantity: { gte: request.quantity - QTY_EPSILON } },
		data: { quantity: { decrement: request.quantity } },
	});
	if (taken.count !== 1) throw new InsufficientStockError();

	await tx.inventoryTransaction.create({
		data: {
			inventoryId: request.inventoryId,
			quantity: request.quantity,
			transactionType: "REQUEST",
			notes: `Approved request #${request.id} for ${request.employee.fullName} (approved by ${actor.name})`,
			employeeId: request.employeeId,
			requestId: request.id, // links the stock movement to the request (a single request or one line of a group)
		},
	});
	await tx.employeeInventory.upsert({
		where: { employeeId_inventoryId: { employeeId: request.employeeId, inventoryId: request.inventoryId } },
		update: { quantity: { increment: request.quantity } },
		create: { employeeId: request.employeeId, inventoryId: request.inventoryId, quantity: request.quantity },
	});
	return { ok: true, request };
}

/**
 * Approve every pending line of a group in one transaction with few round trips (a group can have ~30 lines and
 * each query is a network call): claim all lines in one update, take stock per line (conditional, as in
 * approveLineInTx), then write the transactions and the employee's stock in bulk. Same all-or-nothing behaviour.
 */
async function approveGroupInTx(tx: Prisma.TransactionClient, groupId: number, actor: Actor): Promise<LineRequest[]> {
	const lines = await tx.inventoryRequest.findMany({
		where: { groupId, status: "PENDING" },
		include: { inventory: { select: { itemName: true } }, employee: { select: { fullName: true } } },
		orderBy: { id: "asc" },
	});
	if (lines.length === 0) return [];

	const claimed = await tx.inventoryRequest.updateMany({
		where: { id: { in: lines.map((l) => l.id) }, status: "PENDING" },
		data: { status: "APPROVED", approvedBy: actor.id, approvedAt: new Date() },
	});
	if (claimed.count !== lines.length) throw new GroupLineError("Only pending requests can be approved or rejected."); // decided meanwhile

	// each update is conditional and atomic on its own, so they can run side by side
	const taken = await Promise.all(
		lines.map((line) =>
			tx.inventory.updateMany({
				where: { id: line.inventoryId, quantity: { gte: line.quantity - QTY_EPSILON } },
				data: { quantity: { decrement: line.quantity } },
			}),
		),
	);
	if (taken.some((t) => t.count !== 1)) throw new InsufficientStockError();

	await tx.inventoryTransaction.createMany({
		data: lines.map((line) => ({
			inventoryId: line.inventoryId,
			quantity: line.quantity,
			transactionType: "REQUEST" as const,
			notes: `Approved request #${line.id} for ${line.employee.fullName} (approved by ${actor.name})`,
			employeeId: line.employeeId,
			requestId: line.id, // links each stock movement to its request line
		})),
	});

	// The employee's own stock: add to the rows that exist, create the rest (sums per employee + item)
	const wanted = new Map<string, { employeeId: number; inventoryId: number; quantity: number }>();
	for (const line of lines) {
		const key = `${line.employeeId}:${line.inventoryId}`;
		const w = wanted.get(key);
		if (w) w.quantity += line.quantity;
		else wanted.set(key, { employeeId: line.employeeId, inventoryId: line.inventoryId, quantity: line.quantity });
	}
	const existing = await tx.employeeInventory.findMany({
		where: { employeeId: { in: [...new Set(lines.map((l) => l.employeeId))] }, inventoryId: { in: [...new Set(lines.map((l) => l.inventoryId))] } },
		select: { employeeId: true, inventoryId: true },
	});
	const have = new Set(existing.map((e) => `${e.employeeId}:${e.inventoryId}`));
	const toCreate = [...wanted.entries()].filter(([key]) => !have.has(key)).map(([, w]) => w);
	if (toCreate.length) await tx.employeeInventory.createMany({ data: toCreate });
	await Promise.all(
		[...wanted.entries()]
			.filter(([key]) => have.has(key))
			.map(([, w]) =>
				tx.employeeInventory.update({
					where: { employeeId_inventoryId: { employeeId: w.employeeId, inventoryId: w.inventoryId } },
					data: { quantity: { increment: w.quantity } },
				}),
			),
	);
	return lines;
}

function approveLog(actor: Actor, request: LineRequest, groupId?: number | null) {
	return logActivity({
		actorId: actor.id,
		targetUserId: request.employeeId,
		action: "INVENTORY_REQUEST_APPROVE",
		entityType: "InventoryRequest",
		entityId: request.id,
		details: `${actor.name} approved request #${request.id}: ${request.quantity} of "${request.inventory.itemName}" for ${request.employee.fullName}${groupId ? ` (request group #${groupId})` : ""}`,
	});
}

/** Rejection reasons are stored as a "REJECTION: …" line appended to the request's own notes. */
function withRejectionNote(notes: string | null, reason: string): string | null {
	if (!reason) return notes;
	const line = `REJECTION: ${reason}`;
	return notes ? `${notes}\n${line}` : line;
}

/**
 * Approve a pending request (one item line): move the quantity from store stock into the
 * employee's stock. Runs in one transaction and only claims the request while it is still
 * PENDING, so a double click or two approvers can't approve twice, and stock is only
 * decremented while enough remains. Works for single requests and for one line of a group.
 * `_approverId` is ignored; the logged-in user is the approver.
 */
export async function approveInventoryRequest(requestId: number, _approverId?: number): Promise<ApprovalResult> {
	const actor = await requireRole([...APPROVER_ROLES]);
	if (!actor) return { success: false, message: "Unauthorized. Please log in." };

	try {
		const outcome = await prisma.$transaction((tx) => approveLineInTx(tx, requestId, actor));
		if (!outcome.ok) return { success: false, message: outcome.message };

		await approveLog(actor, outcome.request, outcome.request.groupId);
		await checkLowStock(outcome.request.inventoryId);
		revalidateRequests();
		return { success: true, message: "Inventory request approved." };
	} catch (error) {
		if (error instanceof InsufficientStockError) {
			// The transaction rolled back (the request is PENDING again): name the item and how much is in stock
			const line = await prisma.inventoryRequest.findUnique({ where: { id: requestId }, include: { inventory: WITH_UNIT } }).catch(() => null);
			return {
				success: false,
				message: line
					? `Not enough stock to approve ${line.inventory.itemName}: in stock ${formatQty(line.inventory.quantity, line.inventory)}, requested ${formatQty(line.quantity, line.inventory)}. Approve it after the item is restocked.`
					: "Not enough stock to approve this request.",
			};
		}
		console.error("Error approving inventory request:", error);
		return { success: false, message: "Failed to approve the request. Please try again." };
	}
}

/**
 * Approve every still-pending line of a grouped request; all or nothing. One transaction: if any
 * line lacks stock (or was approved/rejected in the meantime and nothing is left), nothing changes,
 * and the message names the short items so the approver can approve/reject lines one by one instead.
 */
export async function approveInventoryRequestGroup(groupId: number): Promise<ApprovalResult> {
	const actor = await requireRole([...APPROVER_ROLES]);
	if (!actor) return { success: false, message: "Unauthorized. Please log in." };
	if (!groupIdSchema.safeParse(groupId).success) return { success: false, message: "Inventory request not found." };

	try {
		const approved = await prisma.$transaction(async (tx) => {
			return approveGroupInTx(tx, groupId, actor);
		}, { maxWait: 5000, timeout: 15000 });
		if (approved.length === 0) return { success: false, message: "Only pending requests can be approved or rejected." };

		await Promise.all(approved.map((request) => approveLog(actor, request, groupId)));
		await logActivity({
			actorId: actor.id,
			targetUserId: approved[0].employeeId,
			action: "INVENTORY_REQUEST_GROUP_APPROVE",
			entityType: "InventoryRequestGroup",
			entityId: groupId,
			details: `${actor.name} approved ${approved.length} item(s) of request group #${groupId} for ${approved[0].employee.fullName}`,
		});
		await checkLowStock(approved.map((r) => r.inventoryId));
		revalidateRequests();
		return { success: true, message: approved.length === 1 ? "Inventory request approved." : `Approved all ${approved.length} items of the request.` };
	} catch (error) {
		if (error instanceof InsufficientStockError) {
			const short = await shortLines(groupId);
			return {
				success: false,
				message: short
					? `Not enough stock to approve: ${short}. Nothing was approved. Approve the covered items one by one, or wait for a restock.`
					: "Not enough stock to approve this request. Nothing was approved.",
			};
		}
		if (error instanceof GroupLineError) return { success: false, message: error.message };
		console.error("Error approving inventory request group:", error);
		return { success: false, message: "Failed to approve the request. Please try again." };
	}
}

class GroupLineError extends Error {}

/** "Cable (available 2 m, requested 5 m); …" for the pending lines whose item is short right now (message only). */
async function shortLines(groupId: number): Promise<string> {
	const lines = await prisma.inventoryRequest.findMany({ where: { groupId, status: "PENDING" }, include: { inventory: WITH_UNIT }, orderBy: { id: "asc" } });
	return lines
		.filter((l) => l.quantity > l.inventory.quantity + QTY_EPSILON)
		.map((l) => `${l.inventory.itemName} (available ${formatQty(l.inventory.quantity, l.inventory)}, requested ${formatQty(l.quantity, l.inventory)})`)
		.join("; ");
}

/**
 * Reject a pending request. The reason is added to the request's notes
 * (the employee's own notes are kept). `_approverId` is ignored.
 */
export async function rejectInventoryRequest(requestId: number, _approverId?: number, rejectionReason?: string): Promise<ApprovalResult> {
	const actor = await requireRole([...APPROVER_ROLES]);
	if (!actor) return { success: false, message: "Unauthorized. Please log in." };

	const reason = rejectionReason?.trim().slice(0, 500) || "";
	try {
		const request = await prisma.inventoryRequest.findUnique({
			where: { id: requestId },
			include: { employee: { select: { fullName: true } } },
		});
		if (!request) return { success: false, message: "Inventory request not found." };

		const claimed = await prisma.inventoryRequest.updateMany({
			where: { id: requestId, status: "PENDING" },
			data: {
				status: "REJECTED",
				approvedBy: actor.id,
				approvedAt: new Date(),
				...(reason ? { notes: withRejectionNote(request.notes, reason) } : {}),
			},
		});
		if (claimed.count !== 1) return { success: false, message: "Only pending requests can be approved or rejected." };

		await logActivity({
			actorId: actor.id,
			targetUserId: request.employeeId,
			action: "INVENTORY_REQUEST_REJECT",
			entityType: "InventoryRequest",
			entityId: requestId,
			details: `${actor.name} rejected request #${requestId} of ${request.employee.fullName}${reason ? `: ${reason}` : ""}`,
		});
		revalidateRequests();
		return { success: true, message: "Inventory request rejected." };
	} catch (error) {
		console.error("Error rejecting inventory request:", error);
		return { success: false, message: "Failed to reject the request. Please try again." };
	}
}

/** Reject every still-pending line of a grouped request (one transaction, same reason on each line). */
export async function rejectInventoryRequestGroup(groupId: number, rejectionReason?: string): Promise<ApprovalResult> {
	const actor = await requireRole([...APPROVER_ROLES]);
	if (!actor) return { success: false, message: "Unauthorized. Please log in." };
	if (!groupIdSchema.safeParse(groupId).success) return { success: false, message: "Inventory request not found." };

	const reason = rejectionReason?.trim().slice(0, 500) || "";
	try {
		const rejected = await prisma.$transaction(async (tx) => {
			const pending = await tx.inventoryRequest.findMany({ where: { groupId, status: "PENDING" }, include: { employee: { select: { fullName: true } } }, orderBy: { id: "asc" } });
			// Lines of one group normally share the same notes, so this is one update per distinct notes value
			const byNotes = new Map<string | null, number[]>();
			for (const line of pending) byNotes.set(line.notes, [...(byNotes.get(line.notes) ?? []), line.id]);
			const results = await Promise.all(
				[...byNotes.entries()].map(async ([notes, ids]) => ({
					ids,
					claimed: await tx.inventoryRequest.updateMany({
						where: { id: { in: ids }, status: "PENDING" },
						data: { status: "REJECTED", approvedBy: actor.id, approvedAt: new Date(), ...(reason ? { notes: withRejectionNote(notes, reason) } : {}) },
					}),
				})),
			);
			if (results.some((r) => r.claimed.count !== r.ids.length)) throw new GroupLineError("Only pending requests can be approved or rejected.");
			return pending;
		}, { maxWait: 5000, timeout: 15000 });
		if (rejected.length === 0) return { success: false, message: "Only pending requests can be approved or rejected." };

		await Promise.all(
			rejected.map((line) =>
				logActivity({
					actorId: actor.id,
					targetUserId: line.employeeId,
					action: "INVENTORY_REQUEST_REJECT",
					entityType: "InventoryRequest",
					entityId: line.id,
					details: `${actor.name} rejected request #${line.id} of ${line.employee.fullName} (request group #${groupId})${reason ? `: ${reason}` : ""}`,
				}),
			),
		);
		await logActivity({
			actorId: actor.id,
			targetUserId: rejected[0].employeeId,
			action: "INVENTORY_REQUEST_GROUP_REJECT",
			entityType: "InventoryRequestGroup",
			entityId: groupId,
			details: `${actor.name} rejected ${rejected.length} item(s) of request group #${groupId} of ${rejected[0].employee.fullName}${reason ? `: ${reason}` : ""}`,
		});
		revalidateRequests();
		return { success: true, message: rejected.length === 1 ? "Inventory request rejected." : `Rejected all ${rejected.length} items of the request.` };
	} catch (error) {
		if (error instanceof GroupLineError) return { success: false, message: error.message };
		console.error("Error rejecting inventory request group:", error);
		return { success: false, message: "Failed to reject the request. Please try again." };
	}
}
