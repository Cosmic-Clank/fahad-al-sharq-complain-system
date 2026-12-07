"use server";

// Purchase returns: goods received on a purchase order and sent back to the supplier.
// How they are stored and valued is described in lib/purchase-returns.ts. Creating one is for ADMIN and
// INVENTORY_MANAGER (requireRole first); voiding a mistaken one is ADMIN only. The acting user always comes from requireRole.
import { revalidatePath } from "next/cache";
import prismaClient from "@/lib/prisma";
import { requireRole } from "@/lib/authz";
import { logActivity } from "@/lib/activity-log";
import { checkLowStock } from "@/lib/low-stock";
import { lockInventoryItems } from "@/lib/inventory-lock";
import { removeBill, signedBillUrls, uploadBill } from "@/lib/inventory-bills";
import { CUSTOM_UNIT_SELECT, formatQty, isValidQtyForUnit, QTY_EPSILON, UNIT_SELECT, unitLabel, unitRef, type CustomUnitData, type UnitRef } from "@/lib/inventory-units";
import { DELIVERY_EDITABLE_STATUSES, poNumber } from "@/lib/purchase-orders";
import { allocateReturn, purchaseReturnNumber, PURCHASE_RETURN_MESSAGES as M, returnDateField, returnLinesSchema, returnReasonField, returnState, voidReturnReasonField } from "@/lib/purchase-returns";
import { dubaiDayOf, moveToDubaiDay } from "@/lib/warehouse-edit";
import { restockVatTotals } from "@/lib/vat";
import { MAX_EXPORT_ROWS_XLSX } from "@/lib/inventory-export";

type Result = { success: boolean; message: string };

/** A rule broken inside a transaction: thrown to roll it back, its message shown to the user. */
class ReturnError extends Error {}

const TX_OPTIONS = { maxWait: 5000, timeout: 15000 };
/** Purchase returns a page loads at most (it says so when there are more) */
const PURCHASE_RETURNS_PAGE_CAP = 1000;
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const DUBAI_OFFSET_MS = 4 * 60 * 60 * 1000;

const round3 = (n: number) => Number(n.toFixed(3));
const aedText = (n: number) => n.toFixed(2);
/** A return line's unit: its snapshot, with the custom unit taken from the order line's snapshot (or the item) when it is CUSTOM. */
const returnItemUnit = (i: { unit: string; purchaseOrderItem: { customUnit: CustomUnitData | null } | null; inventory: { customUnit: CustomUnitData | null } | null }): UnitRef =>
	unitRef({ unit: i.unit, customUnit: i.purchaseOrderItem?.customUnit ?? i.inventory?.customUnit ?? null });

function requireInventoryAccess() {
	return requireRole(["ADMIN", "INVENTORY_MANAGER"]);
}

function dubaiStamp(d: Date): string {
	return new Date(d.getTime() + DUBAI_OFFSET_MS).toISOString().replace("T", " ").slice(0, 16);
}

function revalidateReturns() {
	for (const base of ["/dashboard/admin/inventory", "/dashboard/inventory_manager"]) {
		revalidatePath(base);
		revalidatePath(`${base}/purchase-returns`);
		revalidatePath(`${base}/purchase-orders`, "layout");
		revalidatePath(`${base}/transactions`);
		revalidatePath(`${base}/restock-costs`);
		revalidatePath(`${base}/low-stock`);
		revalidatePath(`${base}/item/[id]`, "page");
	}
}

// ───────────────────────── reading ─────────────────────────

export interface ReturnableLine {
	/** the delivery row (ADD transaction) the goods came from */
	transactionId: number;
	itemName: string;
	itemCode: string | null;
	unit: UnitRef;
	delivered: number;
	returned: number;
	/** delivered − returned */
	remaining: number;
	/** warehouse stock right now (only early feedback for the form; the server re-checks) */
	stock: number;
	/** the delivery row's VAT-inclusive cost and VAT, and what earlier live returns already took — for the live preview only */
	cost: number;
	vatRate: number | null;
	vatAmount: number | null;
	returnedCost: number;
	returnedVat: number;
}

export interface ReturnableDelivery {
	key: string;
	/** "YYYY-MM-DD HH:mm" Dubai */
	date: string;
	day: string;
	lines: ReturnableLine[];
}

export interface PurchaseReturnView {
	id: number;
	number: string;
	purchaseOrderId: number;
	poNumber: string;
	supplierName: string;
	/** Dubai "YYYY-MM-DD" */
	returnDate: string;
	recordedAt: string;
	recordedByName: string;
	reason: string;
	creditNoteUrl: string | null;
	hasCreditNote: boolean;
	voided: boolean;
	voidedBy: string | null;
	voidReason: string | null;
	items: { itemName: string; itemCode: string | null; unit: UnitRef; quantity: number; cost: number; vatRate: number | null; vatAmount: number | null; net: number | null }[];
	/** VAT-inclusive value credited */
	total: number;
	/** Net / VAT over the items that have a VAT breakdown */
	net: number;
	vat: number;
	vatItems: number;
}

const RETURN_INCLUDE = {
	items: {
		orderBy: { id: "asc" as const },
		include: { purchaseOrderItem: { select: { customUnit: { select: CUSTOM_UNIT_SELECT } } }, inventory: { select: { customUnit: { select: CUSTOM_UNIT_SELECT } } } },
	},
	purchaseOrder: { select: { id: true, supplier: { select: { name: true } } } },
};

type ReturnRow = Awaited<ReturnType<typeof loadReturnRows>>[number];

function loadReturnRows(where: object, take: number) {
	return prismaClient.purchaseReturn.findMany({ where, include: RETURN_INCLUDE, orderBy: [{ returnDate: "desc" }, { id: "desc" }], take });
}

async function toViews(rows: ReturnRow[]): Promise<PurchaseReturnView[]> {
	const links = await signedBillUrls(rows.map((r) => r.creditNotePath ?? ""));
	return rows.map((r) => {
		const parts = r.items.map((i) => ({ cost: i.cost, net: i.vatAmount !== null ? Number((i.cost - i.vatAmount).toFixed(2)) : null, vatAmount: i.vatAmount }));
		const t = restockVatTotals(parts);
		return {
			id: r.id,
			number: purchaseReturnNumber(r.id),
			purchaseOrderId: r.purchaseOrderId,
			poNumber: poNumber(r.purchaseOrderId),
			supplierName: r.purchaseOrder.supplier.name,
			returnDate: r.returnDate,
			recordedAt: dubaiStamp(r.createdAt),
			recordedByName: r.recordedByName,
			reason: r.reason,
			creditNoteUrl: r.creditNotePath ? (links.get(r.creditNotePath) ?? null) : null,
			hasCreditNote: !!r.creditNotePath,
			voided: !!r.voidedAt,
			voidedBy: r.voidedAt ? `${dubaiStamp(r.voidedAt)} by ${r.voidedByName ?? "—"}` : null,
			voidReason: r.voidReason,
			items: r.items.map((i, idx) => ({ itemName: i.itemName, itemCode: i.itemCode, unit: returnItemUnit(i), quantity: i.quantity, cost: i.cost, vatRate: i.vatRate, vatAmount: i.vatAmount, net: parts[idx].net })),
			total: t.total,
			net: t.vat.net,
			vat: t.vat.vat,
			vatItems: t.vat.rows,
		};
	});
}

export interface PurchaseReturnFilters {
	from?: string;
	to?: string;
}

function returnRangeWhere(filters: PurchaseReturnFilters) {
	const from = filters.from && YMD.test(filters.from) ? filters.from : undefined;
	const to = filters.to && YMD.test(filters.to) ? filters.to : undefined;
	return from || to ? { returnDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {};
}

/**
 * The newest purchase returns whose return date is in the range (voided ones included, marked), newest first,
 * at most `rowCap` (the page shows 1,000; exports pass their own limit). Counts and totals of the whole range
 * come from `getPurchaseReturnsSummary`, never from this (possibly cut) list.
 */
export async function getPurchaseReturns(filters: PurchaseReturnFilters, rowCap = PURCHASE_RETURNS_PAGE_CAP): Promise<PurchaseReturnView[]> {
	if (!(await requireInventoryAccess())) return [];
	const cap = Number.isFinite(rowCap) ? Math.min(Math.max(1, Math.floor(rowCap)), MAX_EXPORT_ROWS_XLSX) : PURCHASE_RETURNS_PAGE_CAP;
	const rows = await loadReturnRows(returnRangeWhere(filters), cap);
	return toViews(rows);
}

export interface PurchaseReturnsSummary {
	/** Returns in the range: live ones, voided ones (not counted in the figures) and both together */
	liveCount: number;
	voidedCount: number;
	rowsTotal: number;
	/** VAT-inclusive value credited by the live returns */
	total: number;
	/** Net / VAT over the lines that have a VAT breakdown */
	net: number;
	vat: number;
	vatItems: number;
}

/** Counts and totals of ALL purchase returns in the range (database aggregates, not the page's capped list). */
export async function getPurchaseReturnsSummary(filters: PurchaseReturnFilters): Promise<PurchaseReturnsSummary> {
	const empty = { liveCount: 0, voidedCount: 0, rowsTotal: 0, total: 0, net: 0, vat: 0, vatItems: 0 };
	if (!(await requireInventoryAccess())) return empty;
	const range = returnRangeWhere(filters);
	const live = { ...range, voidedAt: null };
	const [liveCount, voidedCount, all, withVat] = await Promise.all([
		prismaClient.purchaseReturn.count({ where: live }),
		prismaClient.purchaseReturn.count({ where: { ...range, voidedAt: { not: null } } }),
		prismaClient.purchaseReturnItem.aggregate({ where: { purchaseReturn: live }, _sum: { cost: true } }),
		prismaClient.purchaseReturnItem.aggregate({ where: { purchaseReturn: live, vatAmount: { not: null } }, _sum: { cost: true, vatAmount: true }, _count: { _all: true } }),
	]);
	const vatFils = Math.round((withVat._sum.vatAmount ?? 0) * 100);
	const vatCostFils = Math.round((withVat._sum.cost ?? 0) * 100);
	return {
		liveCount,
		voidedCount,
		rowsTotal: liveCount + voidedCount,
		total: Math.round((all._sum.cost ?? 0) * 100) / 100,
		net: (vatCostFils - vatFils) / 100,
		vat: vatFils / 100,
		vatItems: withVat._count._all,
	};
}

/** What the PO page needs: the returns made on this order, and the delivery lines that can still go back (grouped by delivery). */
export async function getPurchaseOrderReturnData(poId: number): Promise<{ returns: PurchaseReturnView[]; deliveries: ReturnableDelivery[] }> {
	if (!(await requireInventoryAccess())) return { returns: [], deliveries: [] };
	if (!Number.isInteger(poId) || poId <= 0) return { returns: [], deliveries: [] };

	const [returnRows, adds] = await Promise.all([
		loadReturnRows({ purchaseOrderId: poId }, 200),
		prismaClient.inventoryTransaction.findMany({
			where: { purchaseOrderId: poId, transactionType: "ADD", voidedAt: null },
			orderBy: [{ createdAt: "asc" }, { id: "asc" }],
			select: { id: true, quantity: true, cost: true, vatRate: true, vatAmount: true, billPath: true, createdAt: true, inventory: { select: { itemName: true, itemCode: true, ...UNIT_SELECT, quantity: true } } },
		}),
	]);

	const sums = adds.length
		? await prismaClient.purchaseReturnItem.groupBy({
				by: ["sourceTransactionId"],
				where: { sourceTransactionId: { in: adds.map((a) => a.id) }, purchaseReturn: { voidedAt: null } },
				_sum: { quantity: true, cost: true, vatAmount: true },
			})
		: [];
	const doneBy = new Map(sums.map((s) => [s.sourceTransactionId, s._sum]));

	const groups = new Map<string, ReturnableDelivery>();
	for (const a of adds) {
		const done = doneBy.get(a.id);
		const returned = round3(done?.quantity ?? 0);
		const remaining = round3(Math.max(0, a.quantity - returned));
		const key = a.billPath ?? a.createdAt.toISOString();
		let g = groups.get(key);
		if (!g) {
			g = { key, date: dubaiStamp(a.createdAt), day: dubaiDayOf(a.createdAt), lines: [] };
			groups.set(key, g);
		}
		g.lines.push({
			transactionId: a.id,
			itemName: a.inventory.itemName,
			itemCode: a.inventory.itemCode,
			unit: unitRef(a.inventory),
			delivered: a.quantity,
			returned,
			remaining: remaining < QTY_EPSILON ? 0 : remaining,
			stock: a.inventory.quantity,
			cost: a.cost ?? 0,
			vatRate: a.vatRate,
			vatAmount: a.vatAmount,
			returnedCost: done?.cost ?? 0,
			returnedVat: done?.vatAmount ?? 0,
		});
	}
	return { returns: await toViews(returnRows), deliveries: [...groups.values()] };
}

// ───────────────────────── create ─────────────────────────

/**
 * Sends goods from a received delivery back to the supplier. FormData: purchaseOrderId, lines (JSON [{ transactionId, quantity }]),
 * returnDate (Dubai YYYY-MM-DD, not in the future), reason (required), creditNote (optional photo/PDF, same limits as bills).
 * One interactive transaction: locks the order row, re-reads the delivery rows, refuses more than is left of a delivery or more
 * than the warehouse holds (conditional stock decrement), then writes the return, its lines and the PURCHASE_RETURN transactions.
 */
export async function createPurchaseReturn(formData: FormData): Promise<Result> {
	const actor = await requireInventoryAccess();
	if (!actor) return { success: false, message: M.notAuthorized };

	const poId = Number(formData.get("purchaseOrderId"));
	if (!Number.isInteger(poId) || poId <= 0) return { success: false, message: M.orderNotFound };

	let rawLines: unknown;
	try {
		rawLines = JSON.parse(String(formData.get("lines") ?? "[]"));
	} catch {
		return { success: false, message: M.linesInvalid };
	}
	const parsedLines = returnLinesSchema.safeParse(rawLines);
	if (!parsedLines.success) return { success: false, message: parsedLines.error.errors[0]?.message ?? M.linesInvalid };
	const lines = parsedLines.data;
	if (new Set(lines.map((l) => l.transactionId)).size !== lines.length) return { success: false, message: M.duplicateLine };

	const date = returnDateField.safeParse(formData.get("returnDate"));
	if (!date.success) return { success: false, message: date.error.errors[0]?.message ?? M.dateInvalid };
	const reason = returnReasonField.safeParse(formData.get("reason") ?? "");
	if (!reason.success) return { success: false, message: reason.error.errors[0]?.message ?? M.reasonRequired };

	// Cheap checks before uploading the file
	const order = await prismaClient.purchaseOrder.findUnique({ where: { id: poId }, select: { status: true, supplier: { select: { name: true } } } });
	if (!order) return { success: false, message: M.orderNotFound };
	if (!DELIVERY_EDITABLE_STATUSES.includes(order.status)) return { success: false, message: M.notReturnable };

	const file = formData.get("creditNote");
	let creditNotePath: string | null = null;
	if (file instanceof File && file.size > 0) {
		const uploaded = await uploadBill(file);
		if ("error" in uploaded) return { success: false, message: uploaded.error === "invalid" ? M.invalidCreditNote : M.creditNoteUploadFailed };
		creditNotePath = uploaded.path;
	}

	const number = poNumber(poId);
	try {
		const now = new Date();
		const outcome = await prismaClient.$transaction(async (tx) => {
			// Lock the order row first: deliveries, corrections and other returns on it wait for us (and we for them)
			const locked = await tx.purchaseOrder.updateMany({ where: { id: poId, status: { in: DELIVERY_EDITABLE_STATUSES } }, data: { updatedAt: now } });
			if (locked.count === 0) throw new ReturnError(M.notReturnable);

			const poItems = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId: poId }, select: { id: true, inventoryId: true, quantityReceived: true, quantityReturned: true } });
			// Lock the items before their unit is read below: a unit change at the same moment waits for this return (or came first and is seen)
			await lockInventoryItems(tx, poItems.map((i) => i.inventoryId).filter((v): v is number => v !== null));
			const ids = lines.map((l) => l.transactionId);
			const rows = await tx.inventoryTransaction.findMany({
				where: { id: { in: ids }, purchaseOrderId: poId, transactionType: "ADD", voidedAt: null },
				select: { id: true, inventoryId: true, quantity: true, cost: true, vatRate: true, vatAmount: true, createdAt: true, inventory: { select: { itemName: true, itemCode: true, ...UNIT_SELECT } } },
			});
			if (rows.length !== ids.length) throw new ReturnError(M.lineMissing);
			const byId = new Map(rows.map((r) => [r.id, r]));
			const sums = await tx.purchaseReturnItem.groupBy({
				by: ["sourceTransactionId"],
				where: { sourceTransactionId: { in: ids }, purchaseReturn: { voidedAt: null } },
				_sum: { quantity: true, cost: true, vatAmount: true },
			});
			const doneBy = new Map(sums.map((s) => [s.sourceTransactionId, s._sum]));

			const planned: {
				row: (typeof rows)[number];
				quantity: number;
				gross: number;
				vat: number | null;
				vatRate: number | null;
				poItemId: number;
			}[] = [];
			for (const l of lines) {
				const row = byId.get(l.transactionId)!;
				const unit = row.inventory;
				const quantity = round3(l.quantity);
				if (!isValidQtyForUnit(quantity, unit)) throw new ReturnError(M.quantityWhole);
				if (date.data < dubaiDayOf(row.createdAt)) throw new ReturnError(M.dateBeforeDelivery);
				const done = doneBy.get(row.id);
				const left = round3(row.quantity - (done?.quantity ?? 0));
				if (quantity > left + QTY_EPSILON) throw new ReturnError(`You can't return more than is left of this delivery: ${row.inventory.itemName} (${formatQty(Math.max(0, left), unit)} left).`);
				const poItem = poItems.find((i) => i.inventoryId === row.inventoryId);
				if (!poItem) throw new ReturnError(M.lineMissing);
				const value = allocateReturn(
					{ quantity: row.quantity, cost: row.cost ?? 0, vatRate: row.vatRate, vatAmount: row.vatAmount },
					{ quantity: done?.quantity ?? 0, cost: done?.cost ?? 0, vatAmount: done?.vatAmount ?? 0 },
					quantity
				);
				planned.push({ row, quantity, gross: value.gross, vat: value.vat, vatRate: value.vatRate, poItemId: poItem.id });
			}

			// Stock out (conditional, so a concurrent request or usage can't push it below zero), and the order line's returned quantity
			for (const p of planned) {
				const unit = p.row.inventory;
				const took = await tx.inventory.updateMany({ where: { id: p.row.inventoryId, quantity: { gte: p.quantity - QTY_EPSILON } }, data: { quantity: { decrement: p.quantity } } });
				if (took.count === 0) {
					const current = await tx.inventory.findUnique({ where: { id: p.row.inventoryId }, select: { quantity: true } });
					throw new ReturnError(`Not enough stock to return ${p.row.inventory.itemName}: ${formatQty(current?.quantity ?? 0, unit)} in stock, ${formatQty(p.quantity, unit)} to return.`);
				}
				const poItem = poItems.find((i) => i.id === p.poItemId)!;
				if (poItem.quantityReturned + p.quantity > poItem.quantityReceived + QTY_EPSILON) throw new ReturnError(M.lineMissing);
				poItem.quantityReturned = round3(poItem.quantityReturned + p.quantity);
				await tx.purchaseOrderItem.update({ where: { id: p.poItemId }, data: { quantityReturned: poItem.quantityReturned } });
			}

			const created = await tx.purchaseReturn.create({
				data: {
					purchaseOrderId: poId,
					returnDate: date.data,
					reason: reason.data,
					creditNotePath,
					recordedByName: actor.name,
					items: {
						create: planned.map((p) => ({
							purchaseOrderItemId: p.poItemId,
							sourceTransactionId: p.row.id,
							inventoryId: p.row.inventoryId,
							itemName: p.row.inventory.itemName,
							itemCode: p.row.inventory.itemCode,
							unit: p.row.inventory.unit,
							quantity: p.quantity,
							cost: p.gross,
							vatRate: p.vatRate,
							vatAmount: p.vat,
						})),
					},
				},
				select: { id: true },
			});
			const when = moveToDubaiDay(now, date.data);
			await tx.inventoryTransaction.createMany({
				data: planned.map((p) => ({
					inventoryId: p.row.inventoryId,
					quantity: p.quantity,
					transactionType: "PURCHASE_RETURN" as const,
					notes: `Returned to supplier on ${number} — ${reason.data}`,
					cost: p.gross,
					vatRate: p.vatRate,
					vatAmount: p.vat,
					recordedByName: actor.name,
					purchaseOrderId: poId,
					purchaseReturnId: created.id,
					createdAt: when,
				})),
			});
			return { id: created.id, planned, state: returnState(poItems) };
		}, TX_OPTIONS);

		creditNotePath = null; // saved — keep the file
		const total = outcome.planned.reduce((s, p) => s + Math.round(p.gross * 100), 0) / 100;
		await logActivity({
			actorId: actor.id,
			action: "PURCHASE_RETURN_CREATE",
			entityType: "PurchaseReturn",
			entityId: outcome.id,
			details: `${actor.name} returned goods to "${order.supplier.name}" on ${number} (${purchaseReturnNumber(outcome.id)}, dated ${date.data}), ${aedText(total)} AED incl. VAT: ${outcome.planned
				.map((p) => `${p.row.inventory.itemName} ${round3(p.quantity)} ${unitLabel(p.row.inventory)} (${aedText(p.gross)} AED${p.vat !== null ? `, VAT ${p.vatRate}% = ${aedText(p.vat)}` : ""})`)
				.join(", ")}${outcome.state === "ALL" ? " — the whole order is back with the supplier" : ""}. Reason: ${reason.data}`,
		});
		await checkLowStock([...new Set(outcome.planned.map((p) => p.row.inventoryId))]);
		revalidateReturns();
		return { success: true, message: outcome.state === "ALL" ? M.createdAll : M.created };
	} catch (error) {
		if (creditNotePath) await removeBill(creditNotePath);
		if (error instanceof ReturnError) return { success: false, message: error.message };
		console.error("Error recording purchase return:", error);
		return { success: false, message: M.failed };
	}
}

// ───────────────────────── void ─────────────────────────

/** ADMIN only: voids a purchase return recorded by mistake. Its stock is put back and the returned quantities on the order go down again. */
export async function voidPurchaseReturn(input: { id: number; reason: string }): Promise<Result> {
	const actor = await requireRole(["ADMIN"]);
	if (!actor) return { success: false, message: M.voidNotAuthorized };
	if (!input || !Number.isInteger(input.id) || input.id <= 0) return { success: false, message: M.notFound };
	const reason = voidReturnReasonField.safeParse(input.reason);
	if (!reason.success) return { success: false, message: reason.error.errors[0]?.message ?? M.voidReasonRequired };

	const head = await prismaClient.purchaseReturn.findUnique({ where: { id: input.id }, select: { purchaseOrderId: true } });
	if (!head) return { success: false, message: M.notFound };

	try {
		const now = new Date();
		const outcome = await prismaClient.$transaction(async (tx) => {
			// Same lock as creating a return / receiving / correcting a delivery on this order
			await tx.purchaseOrder.updateMany({ where: { id: head.purchaseOrderId }, data: { updatedAt: now } });
			const claimed = await tx.purchaseReturn.updateMany({ where: { id: input.id, voidedAt: null }, data: { voidedAt: now, voidedByName: actor.name, voidReason: reason.data } });
			if (claimed.count === 0) throw new ReturnError(M.alreadyVoided);

			const items = await tx.purchaseReturnItem.findMany({ where: { returnId: input.id }, include: RETURN_INCLUDE.items.include });
			for (const i of items) {
				if (i.inventoryId !== null) await tx.inventory.update({ where: { id: i.inventoryId }, data: { quantity: { increment: i.quantity } } });
				if (i.purchaseOrderItemId !== null) {
					const line = await tx.purchaseOrderItem.findUnique({ where: { id: i.purchaseOrderItemId }, select: { quantityReturned: true } });
					if (line) await tx.purchaseOrderItem.update({ where: { id: i.purchaseOrderItemId }, data: { quantityReturned: Math.max(0, round3(line.quantityReturned - i.quantity)) } });
				}
			}
			await tx.inventoryTransaction.updateMany({ where: { purchaseReturnId: input.id, voidedAt: null }, data: { voidedAt: now, voidedByName: actor.name, voidReason: reason.data } });
			return { items };
		}, TX_OPTIONS);

		await logActivity({
			actorId: actor.id,
			action: "PURCHASE_RETURN_VOID",
			entityType: "PurchaseReturn",
			entityId: input.id,
			details: `${actor.name} voided ${purchaseReturnNumber(input.id)} on ${poNumber(head.purchaseOrderId)}; stock put back: ${outcome.items.map((i) => `${i.itemName} ${round3(i.quantity)} ${unitLabel(returnItemUnit(i))}`).join(", ")}. Reason: ${reason.data}`,
		});
		await checkLowStock([...new Set(outcome.items.map((i) => i.inventoryId).filter((v): v is number => v !== null))]);
		revalidateReturns();
		return { success: true, message: M.voided };
	} catch (error) {
		if (error instanceof ReturnError) return { success: false, message: error.message };
		console.error("Error voiding purchase return:", error);
		return { success: false, message: M.failed };
	}
}
