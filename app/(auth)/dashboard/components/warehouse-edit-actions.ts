"use server";

// Admin-only corrections of saved warehouse records: restocks and purchase-order deliveries.
// How they are stored is described in lib/warehouse-edit.ts. Every function here starts with
// requireRole(["ADMIN"]); the inventory manager can record restocks and deliveries but not change them.
import { z } from "zod";
import { revalidatePath } from "next/cache";
import prismaClient from "@/lib/prisma";
import type { Prisma } from "@/app/generated/prisma";
import { requireRole } from "@/lib/authz";
import { logActivity } from "@/lib/activity-log";
import { round2 } from "@/lib/hr-payroll";
import { priceAmount, VAT_MESSAGES, vatModeField, vatRateField, vatText } from "@/lib/vat";
import { checkLowStock } from "@/lib/low-stock";
import { BILL_MESSAGES, MAX_RESTOCK_COST } from "@/lib/inventory-bill-rules";
import { removeBill, uploadBill } from "@/lib/inventory-bills";
import { lockInventoryItems } from "@/lib/inventory-lock";
import { formatQty, isValidQtyForUnit, QTY_EPSILON, UNIT_SELECT, unitLabel, type UnitRef, type UnitSource } from "@/lib/inventory-units";
import { DELIVERY_EDITABLE_STATUSES, derivePoStatus, MAX_PO_LINE_COST, poNumber } from "@/lib/purchase-orders";
import { PURCHASE_RETURN_MESSAGES } from "@/lib/purchase-returns";
import {
	DEFAULT_RESTOCK_NOTE,
	dubaiDayOf,
	moveToDubaiDay,
	NOT_RESTOCK_NOTES,
	restockDateField,
	restockEditSchema,
	sharedBillReplacedMessage,
	voidReasonSchema,
	WAREHOUSE_EDIT_MESSAGES as M,
} from "@/lib/warehouse-edit";

type Result = { success: boolean; message: string };
type Tx = Prisma.TransactionClient;

/** A rule broken inside a transaction: thrown to roll it back, its message shown to the user. */
class EditError extends Error {}

const TX_OPTIONS = { maxWait: 5000, timeout: 15000 };

function revalidateWarehouse() {
	for (const base of ["/dashboard/admin/inventory", "/dashboard/inventory_manager"]) {
		revalidatePath(base);
		revalidatePath(`${base}/transactions`);
		revalidatePath(`${base}/restock-costs`);
		revalidatePath(`${base}/low-stock`);
		revalidatePath(`${base}/item/[id]`, "page");
		revalidatePath(`${base}/purchase-orders`, "layout");
	}
}

const num = (n: number) => Number(n.toFixed(3));
const unitWord = (u: UnitRef) => unitLabel(u);

// ─────────────────────────── shared pieces ───────────────────────────

interface Row {
	id: number;
	inventoryId: number;
	quantity: number;
	cost: number | null;
	vatRate: number | null;
	vatAmount: number | null;
	notes: string | null;
	billPath: string | null;
	createdAt: Date;
	originalQuantity: number | null;
	supplierName: string | null;
	purchaseOrderId: number | null;
	inventory: { itemName: string } & UnitSource;
}

const ROW_SELECT = {
	id: true,
	inventoryId: true,
	quantity: true,
	cost: true,
	vatRate: true,
	vatAmount: true,
	notes: true,
	billPath: true,
	createdAt: true,
	originalQuantity: true,
	supplierName: true,
	purchaseOrderId: true,
	inventory: { select: { itemName: true, ...UNIT_SELECT } },
} as const;

/** The restock the admin clicked, plus, for a PO delivery, the other lines of that delivery (same bill). */
async function loadGroup(tx: Tx, anchorId: number, expectPo: boolean): Promise<{ anchor: Row; rows: Row[]; po: { id: number; status: Parameters<typeof derivePoStatus>[0]; supplierName: string } | null }> {
	const anchor = await tx.inventoryTransaction.findUnique({
		where: { id: anchorId },
		select: { ...ROW_SELECT, transactionType: true, voidedAt: true },
	});
	if (!anchor) throw new EditError(M.notFound);
	if (anchor.transactionType !== "ADD" || (anchor.notes !== null && NOT_RESTOCK_NOTES.includes(anchor.notes))) throw new EditError(M.notRestock);
	if (anchor.voidedAt) throw new EditError(M.alreadyVoided);
	if (expectPo && anchor.purchaseOrderId === null) throw new EditError(M.notDelivery);
	if (!expectPo && anchor.purchaseOrderId !== null) throw new EditError(M.isDelivery);
	if (anchor.purchaseOrderId === null) return { anchor, rows: [anchor], po: null };

	// Lock the order row first: receiving, editing and cancelling on it wait for us (and we for them)
	const locked = await tx.purchaseOrder.updateMany({ where: { id: anchor.purchaseOrderId, status: { in: DELIVERY_EDITABLE_STATUSES } }, data: { updatedAt: new Date() } });
	if (locked.count === 0) throw new EditError(M.deliveryNotEditable);
	const po = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: anchor.purchaseOrderId }, select: { id: true, status: true, supplier: { select: { name: true } } } });
	const rows = await tx.inventoryTransaction.findMany({
		where: { purchaseOrderId: po.id, transactionType: "ADD", voidedAt: null, ...(anchor.billPath ? { billPath: anchor.billPath } : { createdAt: anchor.createdAt }) },
		select: ROW_SELECT,
		orderBy: { id: "asc" },
	});
	// Goods already sent back to the supplier (purchase returns): the delivery can't change under them, void those first
	const returned = await tx.purchaseReturnItem.count({ where: { sourceTransactionId: { in: rows.map((r) => r.id) }, purchaseReturn: { voidedAt: null } } });
	if (returned > 0) throw new EditError(PURCHASE_RETURN_MESSAGES.deliveryHasReturns);
	return { anchor, rows, po: { id: po.id, status: po.status, supplierName: po.supplier.name } };
}

/** Changes the store quantity of an item by `delta`; a decrease is refused if it would make the stock negative. */
async function moveStock(tx: Tx, row: Row, delta: number): Promise<void> {
	if (Math.abs(delta) <= QTY_EPSILON) return;
	if (delta > 0) {
		await tx.inventory.update({ where: { id: row.inventoryId }, data: { quantity: { increment: delta } } });
		return;
	}
	const take = -delta;
	const done = await tx.inventory.updateMany({ where: { id: row.inventoryId, quantity: { gte: take - QTY_EPSILON } }, data: { quantity: { decrement: take } } });
	if (done.count === 0) {
		const current = await tx.inventory.findUnique({ where: { id: row.inventoryId }, select: { quantity: true } });
		throw new EditError(`This change would make the stock negative: only ${formatQty(current?.quantity ?? 0, row.inventory)} in stock, ${formatQty(take, row.inventory)} would be taken out.`);
	}
}

/** Changes what the order says was received on the line of this item, and re-derives the order's status. */
async function syncPurchaseOrder(tx: Tx, po: { id: number; status: Parameters<typeof derivePoStatus>[0] }, receivedDeltas: Map<number, number>, actorName: string, now: Date): Promise<{ from: string; to: string }> {
	const items = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId: po.id } });
	for (const [inventoryId, delta] of receivedDeltas) {
		if (Math.abs(delta) <= QTY_EPSILON) continue;
		const line = items.find((i) => i.inventoryId === inventoryId);
		if (!line) throw new EditError(M.poLineLost);
		const next = Number((line.quantityReceived + delta).toFixed(3));
		if (next < -QTY_EPSILON) throw new EditError(M.deliveryLinesInvalid);
		if (next > line.quantity + QTY_EPSILON) throw new EditError(M.deliveryTooMuch);
		await tx.purchaseOrderItem.update({ where: { id: line.id }, data: { quantityReceived: Math.max(0, next) } });
		line.quantityReceived = Math.max(0, next);
	}
	const status = derivePoStatus(po.status, items);
	if (status !== po.status) {
		const finished = status === "RECEIVED" ? { finishedAt: now, finishedByName: actorName } : status === "CANCELLED" || status === "CLOSED" ? {} : { finishedAt: null, finishedByName: null, finishReason: null };
		await tx.purchaseOrder.update({ where: { id: po.id }, data: { status, ...finished } });
	}
	return { from: po.status, to: status };
}

/** Marks one restock row voided (only if still live and unchanged) and takes its stock back. */
async function voidRow(tx: Tx, row: Row, reason: string, actorName: string, now: Date): Promise<void> {
	const claimed = await tx.inventoryTransaction.updateMany({ where: { id: row.id, voidedAt: null, quantity: row.quantity }, data: { voidedAt: now, voidedByName: actorName, voidReason: reason } });
	if (claimed.count === 0) throw new EditError(M.changedMeanwhile);
	await moveStock(tx, row, -row.quantity);
}

/**
 * The live plain restocks (no purchase order) that carry this bill file: the lines of one invoice restocked together
 * ("Restock several items"). A bill replaced on one of them is replaced on all of them; voided lines keep the old file.
 */
function sharedInvoiceWhere(billPath: string): Prisma.InventoryTransactionWhereInput {
	return { billPath, purchaseOrderId: null, transactionType: "ADD", voidedAt: null, OR: [{ notes: null }, { notes: { notIn: NOT_RESTOCK_NOTES } }] };
}

async function replaceBill(oldPaths: (string | null)[], newPath: string | null): Promise<void> {
	if (!newPath) return;
	for (const old of new Set(oldPaths.filter((p): p is string => !!p && p !== newPath))) {
		// A bill file is shared by all lines of one delivery: delete it only when nothing refers to it any more
		const stillUsed = await prismaClient.inventoryTransaction.count({ where: { billPath: old } });
		if (stillUsed === 0) await removeBill(old);
	}
}

/** First problem of a zod parse, as a message. */
function firstMessage(error: z.ZodError): string {
	return error.errors[0]?.message ?? M.failed;
}

// ─────────────────────────── single restock (no purchase order) ───────────────────────────

/**
 * Corrects a restock: quantity, total cost (unit price = cost / quantity), date, supplier, note and bill file.
 * A changed quantity moves the item's stock by the difference, atomically; it is refused if the stock would go negative.
 * FormData: id, expectedQuantity (what the admin saw), quantity, cost, date, supplierName, notes, bill (optional replacement file).
 */
export async function updateRestock(formData: FormData): Promise<Result> {
	const actor = await requireRole(["ADMIN"]);
	if (!actor) return { success: false, message: M.notAuthorized };

	const id = Number(formData.get("id"));
	const expectedQuantity = Number(formData.get("expectedQuantity"));
	if (!Number.isInteger(id) || id <= 0 || !Number.isFinite(expectedQuantity)) return { success: false, message: M.notFound };

	const before = await prismaClient.inventoryTransaction.findUnique({
		where: { id },
		select: { cost: true, vatRate: true, billPath: true, purchaseOrderId: true, voidedAt: true, transactionType: true, notes: true, inventory: { select: { ...UNIT_SELECT } } },
	});
	if (!before) return { success: false, message: M.notFound };
	if (before.transactionType !== "ADD" || (before.notes !== null && NOT_RESTOCK_NOTES.includes(before.notes))) return { success: false, message: M.notRestock };
	if (before.voidedAt) return { success: false, message: M.alreadyVoided };
	if (before.purchaseOrderId !== null) return { success: false, message: M.isDelivery };

	// Restocks made before costs were required have none; those may stay without (everything else needs one)
	const parsed = restockEditSchema(before.inventory, { costOptional: before.cost === null, vatOptional: before.vatRate === null }).safeParse({
		quantity: formData.get("quantity"),
		cost: formData.get("cost"),
		vatRate: formData.get("vatRate") ?? "",
		vatMode: formData.get("vatMode") ?? "INCL",
		date: formData.get("date"),
		supplierName: formData.get("supplierName") ?? "",
		notes: formData.get("notes") ?? "",
	});
	if (!parsed.success) return { success: false, message: firstMessage(parsed.error) };
	const input = parsed.data;
	// Net / VAT / total are worked out here from what the admin typed (cost = the VAT-inclusive total). An old restock that has
	// no VAT breakdown may stay without one ("not recorded"): then the amount is kept as the total, as it always was.
	const priced = input.cost === undefined ? null : priceAmount(input.cost, input.vatMode, input.vatRate);
	if (priced && priced.cost > MAX_RESTOCK_COST) return { success: false, message: M.costTooHigh };
	const cost = priced ? priced.cost : null;
	const vatRate = priced ? priced.vatRate : null;
	const vatAmount = priced ? priced.vatAmount : null;

	const file = formData.get("bill");
	let newBillPath: string | null = null;
	if (file instanceof File && file.size > 0) {
		const uploaded = await uploadBill(file);
		if ("error" in uploaded) return { success: false, message: uploaded.error === "invalid" ? BILL_MESSAGES.invalidBill : BILL_MESSAGES.billUploadFailed };
		newBillPath = uploaded.path;
	}

	try {
		const now = new Date();
		const outcome = await prismaClient.$transaction(async (tx) => {
			const { anchor: row } = await loadGroup(tx, id, false);
			if (Math.abs(row.quantity - expectedQuantity) > QTY_EPSILON) throw new EditError(M.changedMeanwhile);
			// Item locked and its unit re-read (the form was validated against the unit read before the transaction)
			await lockInventoryItems(tx, [row.inventoryId]);
			const unitNow = await tx.inventory.findUnique({ where: { id: row.inventoryId }, select: UNIT_SELECT });
			// (only a CHANGED quantity is checked: an old part-quantity row may keep its quantity while its note or cost is corrected)
			const newQuantity = Number(input.quantity.toFixed(3));
			if (unitNow && Math.abs(newQuantity - row.quantity) > QTY_EPSILON && newQuantity > QTY_EPSILON && !isValidQtyForUnit(newQuantity, unitNow)) throw new EditError(M.quantityWhole);

			const userNote = input.notes ?? "";
			const notes = userNote || DEFAULT_RESTOCK_NOTE;
			const supplierName = input.supplierName ? input.supplierName : null;
			const date = dubaiDayOf(row.createdAt) !== input.date ? moveToDubaiDay(row.createdAt, input.date) : row.createdAt;
			const quantity = Number(input.quantity.toFixed(3));
			const quantityChanged = Math.abs(quantity - row.quantity) > QTY_EPSILON;

			const changes: string[] = [];
			const u = unitWord(row.inventory);
			if (quantityChanged) changes.push(`quantity ${num(row.quantity)} → ${quantity} ${u}`);
			if ((cost ?? null) !== row.cost) changes.push(`cost ${row.cost ?? "none"} → ${cost ?? "none"} AED (incl. VAT)`);
			if (vatRate !== row.vatRate || vatAmount !== row.vatAmount) changes.push(`VAT ${vatText(row.vatRate, row.vatAmount)} → ${vatText(vatRate, vatAmount)}`);
			if (date.getTime() !== row.createdAt.getTime()) changes.push(`date ${dubaiDayOf(row.createdAt)} → ${input.date}`);
			if (supplierName !== row.supplierName) changes.push(`supplier "${row.supplierName ?? ""}" → "${supplierName ?? ""}"`);
			if (notes !== (row.notes ?? DEFAULT_RESTOCK_NOTE)) changes.push(`note "${row.notes ?? ""}" → "${notes}"`);
			// The bill of an invoice restocked together is one file for all its lines: a new file replaces it on all of them
			const otherLines = newBillPath && row.billPath ? await tx.inventoryTransaction.findMany({ where: { ...sharedInvoiceWhere(row.billPath), id: { not: row.id } }, select: { id: true }, orderBy: { id: "asc" } }) : [];
			if (newBillPath) changes.push(otherLines.length > 0 ? `bill replaced (also on restocks ${otherLines.map((o) => `#${o.id}`).join(", ")} of the same invoice)` : "bill replaced");
			if (changes.length === 0) return { kind: "same" as const };

			const claimed = await tx.inventoryTransaction.updateMany({
				where: { id: row.id, voidedAt: null, quantity: row.quantity },
				data: {
					quantity,
					cost,
					vatRate,
					vatAmount,
					notes,
					supplierName,
					createdAt: date,
					...(newBillPath ? { billPath: newBillPath } : {}),
					...(quantityChanged && row.originalQuantity === null ? { originalQuantity: row.quantity } : {}),
					editedAt: now,
					editedByName: actor.name,
				},
			});
			if (claimed.count === 0) throw new EditError(M.changedMeanwhile);
			if (otherLines.length > 0 && newBillPath) {
				// Only lines still on the old file: one replaced or voided meanwhile makes this save fail instead of mixing bills
				const moved = await tx.inventoryTransaction.updateMany({
					where: { id: { in: otherLines.map((o) => o.id) }, voidedAt: null, billPath: row.billPath },
					data: { billPath: newBillPath, editedAt: now, editedByName: actor.name },
				});
				if (moved.count !== otherLines.length) throw new EditError(M.changedMeanwhile);
			}
			if (quantityChanged) await moveStock(tx, row, quantity - row.quantity);
			const stock = await tx.inventory.findUniqueOrThrow({ where: { id: row.inventoryId }, select: { quantity: true } });
			return { kind: "done" as const, row, changes, stock: stock.quantity, oldBill: row.billPath };
		}, TX_OPTIONS);

		if (outcome.kind === "same") {
			if (newBillPath) await removeBill(newBillPath);
			return { success: false, message: M.nothingChanged };
		}
		// saved; the record points at the new file now, so the catch below must never delete it
		const committedBill = newBillPath;
		newBillPath = null;
		await replaceBill([outcome.oldBill], committedBill);

		await logActivity({
			actorId: actor.id,
			action: "RESTOCK_EDIT",
			entityType: "InventoryTransaction",
			entityId: id,
			details: `${actor.name} corrected restock #${id} of "${outcome.row.inventory.itemName}": ${outcome.changes.join("; ")} (stock now ${num(outcome.stock)} ${unitWord(outcome.row.inventory)})`,
		});
		await checkLowStock(outcome.row.inventoryId);
		revalidateWarehouse();
		return { success: true, message: M.saved };
	} catch (error) {
		if (newBillPath) await removeBill(newBillPath);
		if (error instanceof EditError) return { success: false, message: error.message };
		console.error("Error editing restock:", error);
		return { success: false, message: M.failed };
	}
}

/** Voids a restock that should never have been recorded: its stock is taken back out and it drops out of every total. */
export async function voidRestock(input: { id: number; reason: string }): Promise<Result> {
	const actor = await requireRole(["ADMIN"]);
	if (!actor) return { success: false, message: M.notAuthorized };
	const reason = voidReasonSchema.safeParse(input.reason);
	if (!reason.success) return { success: false, message: firstMessage(reason.error) };
	if (!Number.isInteger(input.id) || input.id <= 0) return { success: false, message: M.notFound };

	try {
		const now = new Date();
		const row = await prismaClient.$transaction(async (tx) => {
			const { anchor } = await loadGroup(tx, input.id, false);
			await voidRow(tx, anchor, reason.data, actor.name, now);
			return anchor;
		}, TX_OPTIONS);

		await logActivity({
			actorId: actor.id,
			action: "RESTOCK_VOID",
			entityType: "InventoryTransaction",
			entityId: row.id,
			details: `${actor.name} voided restock #${row.id} of "${row.inventory.itemName}" (${num(row.quantity)} ${unitWord(row.inventory)}${row.cost !== null ? `, ${row.cost} AED` : ""}). Reason: ${reason.data}`,
		});
		await checkLowStock(row.inventoryId);
		revalidateWarehouse();
		return { success: true, message: M.voided };
	} catch (error) {
		if (error instanceof EditError) return { success: false, message: error.message };
		console.error("Error voiding restock:", error);
		return { success: false, message: M.failed };
	}
}

// ─────────────────────────── purchase-order deliveries ───────────────────────────

const deliveryLinesSchema = z
	.array(
		z.object({
			transactionId: z.number().int().positive(),
			expectedQuantity: z.number().finite(),
			/** 0 = this item did not actually arrive: the line is voided */
			quantity: z.number({ invalid_type_error: M.quantityInvalid }).finite(M.quantityInvalid).min(0, M.quantityInvalid).max(1_000_000, M.quantityInvalid),
			cost: z.number({ invalid_type_error: M.costInvalid }).finite(M.costInvalid).min(0, M.costInvalid).max(MAX_PO_LINE_COST, M.costTooHigh),
		})
	)
	.min(1)
	.max(50);

/**
 * Corrects a received delivery on a purchase order: quantity and cost per item, date, note and the bill file.
 * Quantities move the stock and the order's received totals (and status) by the same difference, atomically.
 * An item set to quantity 0 is voided. FormData: anchorId (any line of the delivery), lines (JSON), date, notes, bill (optional).
 */
export async function updatePurchaseOrderDelivery(formData: FormData): Promise<Result> {
	const actor = await requireRole(["ADMIN"]);
	if (!actor) return { success: false, message: M.notAuthorized };

	const anchorId = Number(formData.get("anchorId"));
	if (!Number.isInteger(anchorId) || anchorId <= 0) return { success: false, message: M.notFound };

	let rawLines: unknown;
	try {
		rawLines = JSON.parse(String(formData.get("lines") ?? "[]"));
	} catch {
		return { success: false, message: M.deliveryLinesInvalid };
	}
	const parsedLines = deliveryLinesSchema.safeParse(rawLines);
	if (!parsedLines.success) return { success: false, message: parsedLines.error.errors[0]?.message ?? M.deliveryLinesInvalid };
	const lines = parsedLines.data;
	if (new Set(lines.map((l) => l.transactionId)).size !== lines.length) return { success: false, message: M.deliveryLinesInvalid };
	if (lines.every((l) => l.quantity <= QTY_EPSILON)) return { success: false, message: M.deliveryAllZero };
	// VAT is one setting for the whole delivery (one bill). Empty = "not recorded", allowed only while its lines have no VAT yet (checked in the transaction).
	const rateText = String(formData.get("vatRate") ?? "").trim();
	let vatRate: number | undefined;
	if (rateText !== "") {
		const r = vatRateField.safeParse(rateText);
		if (!r.success) return { success: false, message: firstMessage(r.error) };
		vatRate = r.data;
	}
	const vatMode = vatModeField.safeParse(formData.get("vatMode") ?? "INCL");
	if (!vatMode.success) return { success: false, message: firstMessage(vatMode.error) };
	// the VAT-inclusive total, worked out here from the typed amounts
	const totalCost = round2(lines.filter((l) => l.quantity > QTY_EPSILON).reduce((s, l) => s + priceAmount(l.cost, vatMode.data, vatRate).cost, 0));
	if (totalCost <= 0) return { success: false, message: M.deliveryCostTotalZero };
	if (totalCost > MAX_PO_LINE_COST) return { success: false, message: M.costTooHigh };

	const date = restockDateField.safeParse(formData.get("date"));
	if (!date.success) return { success: false, message: firstMessage(date.error) };
	const note = z.string().trim().max(500, "Must be at most 500 characters long").safeParse(formData.get("notes") ?? "");
	if (!note.success) return { success: false, message: firstMessage(note.error) };

	const file = formData.get("bill");
	let newBillPath: string | null = null;
	if (file instanceof File && file.size > 0) {
		const uploaded = await uploadBill(file);
		if ("error" in uploaded) return { success: false, message: uploaded.error === "invalid" ? BILL_MESSAGES.invalidBill : BILL_MESSAGES.billUploadFailed };
		newBillPath = uploaded.path;
	}

	try {
		const now = new Date();
		const outcome = await prismaClient.$transaction(async (tx) => {
			const { rows, po } = await loadGroup(tx, anchorId, true);
			if (!po) throw new EditError(M.notDelivery);
			const byId = new Map(rows.map((r) => [r.id, r]));
			// Items locked and their unit re-read: a unit change at the same moment can't be overtaken by a part-quantity correction
			await lockInventoryItems(tx, rows.map((r) => r.inventoryId));
			const unitNow = new Map((await tx.inventory.findMany({ where: { id: { in: rows.map((r) => r.inventoryId) } }, select: { id: true, ...UNIT_SELECT } })).map((i) => [i.id, i]));
			if (vatRate === undefined && rows.some((r) => r.vatRate !== null)) throw new EditError(VAT_MESSAGES.rateRequired);
			if (lines.length !== rows.length || lines.some((l) => !byId.has(l.transactionId))) throw new EditError(M.changedMeanwhile);

			const number = poNumber(po.id);
			const notes = note.data ? `Received on ${number}: ${note.data}` : `Received on ${number}`;
			const changes: string[] = [];
			const receivedDeltas = new Map<number, number>();
			const touched: Row[] = [];

			for (const l of lines) {
				const row = byId.get(l.transactionId)!;
				if (Math.abs(row.quantity - l.expectedQuantity) > QTY_EPSILON) throw new EditError(M.changedMeanwhile);
				const quantity = Number(l.quantity.toFixed(3));
				if (quantity > QTY_EPSILON && !isValidQtyForUnit(quantity, unitNow.get(row.inventoryId) ?? row.inventory)) throw new EditError(M.quantityWhole);
				const priced = priceAmount(l.cost, vatMode.data, vatRate);
				const cost = priced.cost;
				const u = unitWord(row.inventory);
				const label = `"${row.inventory.itemName}"`;

				if (quantity <= QTY_EPSILON) {
					await voidRow(tx, row, "Quantity corrected to 0 on the purchase order", actor.name, now);
					receivedDeltas.set(row.inventoryId, (receivedDeltas.get(row.inventoryId) ?? 0) - row.quantity);
					changes.push(`${label} voided (was ${num(row.quantity)} ${u})`);
					touched.push(row);
					continue;
				}

				const quantityChanged = Math.abs(quantity - row.quantity) > QTY_EPSILON;
				const date2 = dubaiDayOf(row.createdAt) !== date.data ? moveToDubaiDay(row.createdAt, date.data) : row.createdAt;
				const lineChanges: string[] = [];
				if (quantityChanged) lineChanges.push(`quantity ${num(row.quantity)} → ${quantity} ${u}`);
				if (cost !== row.cost) lineChanges.push(`cost ${row.cost ?? "none"} → ${cost} AED (incl. VAT)`);
				if (priced.vatRate !== row.vatRate || priced.vatAmount !== row.vatAmount) lineChanges.push(`VAT ${vatText(row.vatRate, row.vatAmount)} → ${vatText(priced.vatRate, priced.vatAmount)}`);
				if (lineChanges.length) changes.push(`${label}: ${lineChanges.join(", ")}`);
				const shared = date2.getTime() !== row.createdAt.getTime() || notes !== row.notes || !!newBillPath;
				if (lineChanges.length === 0 && !shared) continue;

				const claimed = await tx.inventoryTransaction.updateMany({
					where: { id: row.id, voidedAt: null, quantity: row.quantity },
					data: {
						quantity,
						cost,
						vatRate: priced.vatRate,
						vatAmount: priced.vatAmount,
						notes,
						createdAt: date2,
						...(newBillPath ? { billPath: newBillPath } : {}),
						...(quantityChanged && row.originalQuantity === null ? { originalQuantity: row.quantity } : {}),
						editedAt: now,
						editedByName: actor.name,
					},
				});
				if (claimed.count === 0) throw new EditError(M.changedMeanwhile);
				if (quantityChanged) {
					await moveStock(tx, row, quantity - row.quantity);
					receivedDeltas.set(row.inventoryId, (receivedDeltas.get(row.inventoryId) ?? 0) + (quantity - row.quantity));
				}
				touched.push(row);
			}
			const anchorRow = rows[0];
			if (dubaiDayOf(anchorRow.createdAt) !== date.data) changes.push(`date ${dubaiDayOf(anchorRow.createdAt)} → ${date.data}`);
			if (notes !== anchorRow.notes) changes.push(`note "${anchorRow.notes ?? ""}" → "${notes}"`);
			if (newBillPath) changes.push("bill replaced");
			if (touched.length === 0 && changes.length === 0) return { kind: "same" as const };

			const status = await syncPurchaseOrder(tx, po, receivedDeltas, actor.name, now);
			if (status.from !== status.to) changes.push(`order status ${status.from} → ${status.to}`);
			return { kind: "done" as const, po, number, changes, inventoryIds: [...new Set(rows.map((r) => r.inventoryId))], oldBills: rows.map((r) => r.billPath), supplier: po.supplierName };
		}, TX_OPTIONS);

		if (outcome.kind === "same") {
			if (newBillPath) await removeBill(newBillPath);
			return { success: false, message: M.nothingChanged };
		}
		const committedBill = newBillPath; // saved; the records point at it now, so the catch below must not delete it
		newBillPath = null;
		await replaceBill(outcome.oldBills, committedBill);

		await logActivity({
			actorId: actor.id,
			action: "PO_DELIVERY_EDIT",
			entityType: "PurchaseOrder",
			entityId: outcome.po.id,
			details: `${actor.name} corrected a delivery on ${outcome.number} from "${outcome.supplier}": ${outcome.changes.join("; ")}`,
		});
		await checkLowStock(outcome.inventoryIds);
		revalidateWarehouse();
		return { success: true, message: M.deliverySaved };
	} catch (error) {
		if (newBillPath) await removeBill(newBillPath);
		if (error instanceof EditError) return { success: false, message: error.message };
		console.error("Error editing delivery:", error);
		return { success: false, message: M.failed };
	}
}

/** Voids a whole delivery (all its lines): stock is taken back, the order's received totals and status follow. */
export async function voidPurchaseOrderDelivery(input: { anchorId: number; reason: string }): Promise<Result> {
	const actor = await requireRole(["ADMIN"]);
	if (!actor) return { success: false, message: M.notAuthorized };
	const reason = voidReasonSchema.safeParse(input.reason);
	if (!reason.success) return { success: false, message: firstMessage(reason.error) };
	if (!Number.isInteger(input.anchorId) || input.anchorId <= 0) return { success: false, message: M.notFound };

	try {
		const now = new Date();
		const outcome = await prismaClient.$transaction(async (tx) => {
			const { rows, po } = await loadGroup(tx, input.anchorId, true);
			if (!po) throw new EditError(M.notDelivery);
			const deltas = new Map<number, number>();
			for (const row of rows) {
				await voidRow(tx, row, reason.data, actor.name, now);
				deltas.set(row.inventoryId, (deltas.get(row.inventoryId) ?? 0) - row.quantity);
			}
			const status = await syncPurchaseOrder(tx, po, deltas, actor.name, now);
			return { rows, po, status };
		}, TX_OPTIONS);

		const number = poNumber(outcome.po.id);
		await logActivity({
			actorId: actor.id,
			action: "PO_DELIVERY_VOID",
			entityType: "PurchaseOrder",
			entityId: outcome.po.id,
			details: `${actor.name} voided a delivery on ${number} from "${outcome.po.supplierName}": ${outcome.rows
				.map((r) => `${r.inventory.itemName} ${num(r.quantity)} ${unitWord(r.inventory)}${r.cost !== null ? ` (${r.cost} AED)` : ""}`)
				.join(", ")}${outcome.status.from !== outcome.status.to ? `; order status ${outcome.status.from} → ${outcome.status.to}` : ""}. Reason: ${reason.data}`,
		});
		await checkLowStock([...new Set(outcome.rows.map((r) => r.inventoryId))]);
		revalidateWarehouse();
		return { success: true, message: M.deliveryVoided };
	} catch (error) {
		if (error instanceof EditError) return { success: false, message: error.message };
		console.error("Error voiding delivery:", error);
		return { success: false, message: M.failed };
	}
}

// ─────────────────────────── bill only ───────────────────────────

/**
 * Replaces (or attaches) the bill of a restock, or of a whole delivery on a purchase order, and changes nothing else.
 * The quick "Replace bill" button on Restock Costs and on the order page; the Edit dialogs can still do it too.
 * The new file is uploaded first; the old one is deleted after the save, and only if no row refers to it any more
 * (voided lines keep theirs). A plain restock whose invoice was restocked together with other items ("Restock several
 * items") shares its bill file with those lines: the new file replaces it on every live line of that invoice.
 * Unlike a full edit, purchase returns and the order's status don't block it:
 * the bill is paperwork, no quantity moves.
 * FormData: id (the restock, or any line of the delivery), scope ("restock" | "delivery"), bill (the file).
 */
export async function replaceRestockBill(formData: FormData): Promise<Result> {
	const actor = await requireRole(["ADMIN"]);
	if (!actor) return { success: false, message: M.notAuthorized };

	const id = Number(formData.get("id"));
	const scope = formData.get("scope");
	if (!Number.isInteger(id) || id <= 0 || (scope !== "restock" && scope !== "delivery")) return { success: false, message: M.notFound };
	const expectPo = scope === "delivery";
	const file = formData.get("bill");
	if (!(file instanceof File) || file.size === 0) return { success: false, message: M.billFileRequired };

	// Cheap checks before uploading, so a wrong click leaves no file behind (repeated under the lock below)
	const before = await prismaClient.inventoryTransaction.findUnique({ where: { id }, select: { transactionType: true, notes: true, voidedAt: true, purchaseOrderId: true } });
	if (!before) return { success: false, message: M.notFound };
	if (before.transactionType !== "ADD" || (before.notes !== null && NOT_RESTOCK_NOTES.includes(before.notes))) return { success: false, message: M.notRestock };
	if (before.voidedAt) return { success: false, message: M.alreadyVoided };
	if (expectPo && before.purchaseOrderId === null) return { success: false, message: M.notDelivery };
	if (!expectPo && before.purchaseOrderId !== null) return { success: false, message: M.isDelivery };

	const uploaded = await uploadBill(file);
	if ("error" in uploaded) return { success: false, message: uploaded.error === "invalid" ? BILL_MESSAGES.invalidBill : BILL_MESSAGES.billUploadFailed };
	let newBillPath: string | null = uploaded.path;

	try {
		const now = new Date();
		const outcome = await prismaClient.$transaction(async (tx) => {
			const anchor = await tx.inventoryTransaction.findUnique({ where: { id }, select: { ...ROW_SELECT, transactionType: true, voidedAt: true } });
			if (!anchor) throw new EditError(M.notFound);
			if (anchor.transactionType !== "ADD" || (anchor.notes !== null && NOT_RESTOCK_NOTES.includes(anchor.notes))) throw new EditError(M.notRestock);
			if (anchor.voidedAt) throw new EditError(M.alreadyVoided);
			if (expectPo && anchor.purchaseOrderId === null) throw new EditError(M.notDelivery);
			if (!expectPo && anchor.purchaseOrderId !== null) throw new EditError(M.isDelivery);

			let rows: Row[] = [anchor];
			let po: { id: number; supplierName: string } | null = null;
			if (anchor.purchaseOrderId !== null) {
				// Lock the order row: receiving and editing deliveries on it wait for us (and we for them)
				await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${anchor.purchaseOrderId} FOR UPDATE`;
				const order = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: anchor.purchaseOrderId }, select: { id: true, supplier: { select: { name: true } } } });
				po = { id: order.id, supplierName: order.supplier.name };
				// The live lines of this delivery: they share one bill file (or, with none yet, the moment they were received)
				rows = await tx.inventoryTransaction.findMany({
					where: { purchaseOrderId: order.id, transactionType: "ADD", voidedAt: null, ...(anchor.billPath ? { billPath: anchor.billPath } : { createdAt: anchor.createdAt, billPath: null }) },
					select: ROW_SELECT,
					orderBy: { id: "asc" },
				});
				if (rows.length === 0) throw new EditError(M.changedMeanwhile);
			} else if (anchor.billPath) {
				// A plain restock whose invoice was restocked together with other items: the one file is the bill of every live line
				rows = await tx.inventoryTransaction.findMany({ where: sharedInvoiceWhere(anchor.billPath), select: ROW_SELECT, orderBy: { id: "asc" } });
				if (!rows.some((r) => r.id === anchor.id)) throw new EditError(M.changedMeanwhile);
			}

			// Only rows still pointing at the bill read here: a save of the same record meanwhile makes this one fail, not overwrite it
			const claimed = await tx.inventoryTransaction.updateMany({
				where: { id: { in: rows.map((r) => r.id) }, voidedAt: null, billPath: anchor.billPath },
				data: { billPath: newBillPath, editedAt: now, editedByName: actor.name },
			});
			if (claimed.count !== rows.length) throw new EditError(M.changedMeanwhile);
			return { anchor, rows, po, oldBill: anchor.billPath };
		}, TX_OPTIONS);

		// saved; the records point at the new file now, so the catch below must never delete it
		const committedBill = newBillPath;
		newBillPath = null;
		await replaceBill([outcome.oldBill], committedBill);

		const verb = outcome.oldBill ? "replaced" : "attached";
		const bills = `old bill: ${outcome.oldBill ?? "none"}; new bill: ${committedBill}`;
		if (outcome.po) {
			const number = poNumber(outcome.po.id);
			await logActivity({
				actorId: actor.id,
				action: "PO_DELIVERY_BILL_REPLACE",
				entityType: "PurchaseOrder",
				entityId: outcome.po.id,
				details: `${actor.name} ${verb} the bill of a delivery on ${number} from "${outcome.po.supplierName}" (${outcome.rows.map((r) => r.inventory.itemName).join(", ")}; ${bills})`,
			});
		} else {
			await logActivity({
				actorId: actor.id,
				action: "RESTOCK_BILL_REPLACE",
				entityType: "InventoryTransaction",
				entityId: outcome.anchor.id,
				details:
					outcome.rows.length > 1
						? `${actor.name} ${verb} the bill of an invoice restocked together, on restocks ${outcome.rows.map((r) => `#${r.id} "${r.inventory.itemName}"`).join(", ")} (${bills})`
						: `${actor.name} ${verb} the bill of restock #${outcome.anchor.id} of "${outcome.anchor.inventory.itemName}" (${bills})`,
			});
		}
		revalidateWarehouse();
		if (!outcome.po && outcome.rows.length > 1) return { success: true, message: sharedBillReplacedMessage(outcome.rows.length) };
		return { success: true, message: outcome.oldBill ? M.billReplaced : M.billAttached };
	} catch (error) {
		if (newBillPath) await removeBill(newBillPath);
		if (error instanceof EditError) return { success: false, message: error.message };
		console.error("Error replacing restock bill:", error);
		return { success: false, message: M.failed };
	}
}
