"use server";

import { z } from "zod";
import type { Prisma, Unit } from "@/app/generated/prisma";
import prismaClient from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/authz";
import { logActivity } from "@/lib/activity-log";
import { round2 } from "@/lib/hr-payroll";
import { computeVat, storedVat, sumVat, vatModeField, vatRateField } from "@/lib/vat";
import { todayYmdDubai } from "@/lib/hr-dates";
import { isValidQtyForUnit, QTY_EPSILON, unitLabel, type UnitRef, UNIT_SELECT, CUSTOM_UNIT_SELECT, unitRef, flattenUnit } from "@/lib/inventory-units";
import { BILL_MESSAGES } from "@/lib/inventory-bill-rules";
import { checkLowStock } from "@/lib/low-stock";
import { lockInventoryItems } from "@/lib/inventory-lock";
import { removeBill, signedBillUrls, uploadBill } from "@/lib/inventory-bills";
import { WAREHOUSE_EDIT_MESSAGES } from "@/lib/warehouse-edit";
import {
	ADMIN_ONLY_EDIT_STATUSES,
	derivePoStatus,
	MAX_PO_LINE_COST,
	MAX_PO_LINES,
	MAX_PO_UNIT_PRICE,
	OPEN_PO_STATUSES,
	PO_FILTER_STATUSES,
	PO_MESSAGES,
	poNumber,
	type PoFilter,
	type PurchaseOrderStatus,
} from "@/lib/purchase-orders";

type Result = { success: boolean; message: string };

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const DUBAI_OFFSET_MS = 4 * 60 * 60 * 1000;

/** A rule broken inside a transaction: thrown to roll it back, its message shown to the user. */
class PoError extends Error {}

function requireInventoryAccess() {
	return requireRole(["ADMIN", "INVENTORY_MANAGER"]);
}

/** "YYYY-MM-DD HH:mm" in Dubai time (the server runs in UTC). */
function dubaiStamp(d: Date): string {
	return new Date(d.getTime() + DUBAI_OFFSET_MS).toISOString().replace("T", " ").slice(0, 16);
}

function isRealDate(ymd: string): boolean {
	if (!YMD.test(ymd)) return false;
	const d = new Date(`${ymd}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === ymd;
}

function isOverdue(status: PurchaseOrderStatus, expectedDate: string | null, today: string): boolean {
	return !!expectedDate && OPEN_PO_STATUSES.includes(status) && expectedDate < today;
}

function revalidatePurchaseOrders(stockChanged = false) {
	for (const base of ["/dashboard/admin/inventory", "/dashboard/inventory_manager"]) {
		revalidatePath(`${base}/purchase-orders`, "layout");
		revalidatePath(`${base}/suppliers`);
		if (stockChanged) {
			revalidatePath(base);
			revalidatePath(`${base}/transactions`);
			revalidatePath(`${base}/restock-costs`);
		}
	}
}

// ─────────────────────────── Reading ───────────────────────────

export interface PoListRow {
	id: number;
	number: string;
	status: PurchaseOrderStatus;
	supplierId: number;
	supplierName: string;
	itemCount: number;
	/** Lines fully delivered */
	itemsReceived: number;
	/** Sum of priced lines; null when no line has a price */
	total: number | null;
	hasUnpricedLines: boolean;
	expectedDate: string | null;
	overdue: boolean;
	/** Dubai "YYYY-MM-DD HH:mm" */
	createdAt: string;
	orderedAt: string | null;
}

export interface PoList {
	/** The newest orders matching the filter, at most the row cap */
	rows: PoListRow[];
	/** How many orders match the filter (more than `rows.length` when the list was cut) */
	matching: number;
	counts: { draft: number; open: number; overdue: number };
	/** What is still to be delivered on open orders, at the agreed prices */
	valueOnOrder: number;
}

function lineTotals(items: { quantity: number; unitPrice: number | null }[]) {
	const priced = items.filter((i) => i.unitPrice !== null);
	return {
		total: priced.length ? round2(priced.reduce((s, i) => s + i.quantity * (i.unitPrice ?? 0), 0)) : null,
		hasUnpricedLines: priced.length < items.length,
	};
}

/** Orders the list page loads at most (it says so when there are more) */
const PO_PAGE_CAP = 500;

export async function getPurchaseOrderList(filter: PoFilter = "all", supplierId?: number, rowCap: number = PO_PAGE_CAP): Promise<PoList> {
	const empty: PoList = { rows: [], matching: 0, counts: { draft: 0, open: 0, overdue: 0 }, valueOnOrder: 0 };
	if (!(await requireInventoryAccess())) return empty;
	const cap = Number.isFinite(rowCap) ? Math.min(Math.max(1, Math.floor(rowCap)), 20000) : PO_PAGE_CAP;

	const statuses = PO_FILTER_STATUSES[filter] ?? null;
	const supplierFilter = supplierId && Number.isInteger(supplierId) && supplierId > 0 ? { supplierId } : {};
	const today = todayYmdDubai();

	const where = { ...supplierFilter, ...(statuses ? { status: { in: statuses } } : {}) };
	const [orders, matching, statusCounts, openOrders] = await Promise.all([
		prismaClient.purchaseOrder.findMany({
			where,
			orderBy: { id: "desc" },
			take: cap,
			include: { supplier: { select: { name: true } }, items: { select: { quantity: true, unitPrice: true, quantityReceived: true } } },
		}),
		prismaClient.purchaseOrder.count({ where }),
		prismaClient.purchaseOrder.groupBy({ by: ["status"], where: supplierFilter, _count: { _all: true } }),
		prismaClient.purchaseOrder.findMany({
			where: { ...supplierFilter, status: { in: OPEN_PO_STATUSES } },
			select: { expectedDate: true, items: { select: { quantity: true, unitPrice: true, quantityReceived: true } } },
		}),
	]);

	const countOf = (s: PurchaseOrderStatus) => statusCounts.find((c) => c.status === s)?._count._all ?? 0;

	return {
		matching,
		rows: orders.map((o) => ({
			id: o.id,
			number: poNumber(o.id),
			status: o.status,
			supplierId: o.supplierId,
			supplierName: o.supplier.name,
			itemCount: o.items.length,
			itemsReceived: o.items.filter((i) => i.quantityReceived >= i.quantity - QTY_EPSILON).length,
			...lineTotals(o.items),
			expectedDate: o.expectedDate,
			overdue: isOverdue(o.status, o.expectedDate, today),
			createdAt: dubaiStamp(o.createdAt),
			orderedAt: o.orderedAt ? dubaiStamp(o.orderedAt) : null,
		})),
		counts: {
			draft: countOf("DRAFT"),
			open: countOf("ORDERED") + countOf("PARTIALLY_RECEIVED"),
			overdue: openOrders.filter((o) => isOverdue("ORDERED", o.expectedDate, today)).length,
		},
		valueOnOrder: round2(
			openOrders.reduce((sum, o) => sum + o.items.reduce((s, i) => s + Math.max(0, i.quantity - i.quantityReceived) * (i.unitPrice ?? 0), 0), 0)
		),
	};
}

export interface PoDetailLine {
	id: number;
	inventoryId: number | null;
	itemName: string;
	itemCode: string | null;
	unit: UnitRef;
	quantity: number;
	unitPrice: number | null;
	quantityReceived: number;
	/** Sent back to the supplier (live purchase returns) */
	quantityReturned: number;
	remaining: number;
	lineTotal: number | null;
}

export interface PoDelivery {
	key: string;
	/** Id of one transaction of the delivery: the admin's edit / void actions find the rest from it */
	anchorId: number;
	/** Dubai "YYYY-MM-DD HH:mm" */
	date: string;
	/** Dubai "YYYY-MM-DD" */
	day: string;
	recordedBy: string | null;
	lines: { id: number; itemName: string; unit: UnitRef; quantity: number; cost: number | null; originalQuantity: number | null }[];
	/** VAT-inclusive total of the delivery */
	totalCost: number;
	/** VAT of the delivery: null when its lines have no VAT breakdown (recorded before VAT was added) */
	vat: { rate: number; net: number; vat: number } | null;
	billUrl: string | null;
	hasBill: boolean;
	notes: string | null;
	/** Corrected by an admin after it was recorded: "Dubai stamp by name" */
	editedBy: string | null;
	/** Voided: not counted in the order's received cost; stays listed for the record */
	voided: boolean;
	voidReason: string | null;
	voidedBy: string | null;
}

export interface PoDetail {
	id: number;
	number: string;
	status: PurchaseOrderStatus;
	supplier: { id: number; name: string; contactPerson: string | null; phone: string | null; email: string | null; address: string | null; trn: string | null; isActive: boolean };
	expectedDate: string | null;
	overdue: boolean;
	notes: string | null;
	createdByName: string;
	createdAt: string;
	orderedAt: string | null;
	orderedByName: string | null;
	finishedAt: string | null;
	finishedByName: string | null;
	finishReason: string | null;
	items: PoDetailLine[];
	total: number | null;
	hasUnpricedLines: boolean;
	deliveries: PoDelivery[];
	receivedCost: number;
}

/** Strip the "Received on PO-…" prefix the receive action writes, leaving the user's note. */
function deliveryNote(notes: string | null, number: string): string | null {
	if (!notes) return null;
	const prefix = `Received on ${number}`;
	if (!notes.startsWith(prefix)) return notes;
	const rest = notes.slice(prefix.length).replace(/^\s*[\u2014:]\s*/, "").trim();
	return rest || null;
}

export async function getPurchaseOrderDetail(id: number): Promise<PoDetail | null> {
	if (!(await requireInventoryAccess())) return null;
	if (!Number.isInteger(id) || id <= 0) return null;

	const po = await prismaClient.purchaseOrder.findUnique({
		where: { id },
		include: {
			supplier: true,
			items: { orderBy: { id: "asc" }, include: { customUnit: { select: CUSTOM_UNIT_SELECT } } },
			deliveries: {
				// the order also holds PURCHASE_RETURN transactions (goods sent back): those are shown as returns, not deliveries
				where: { transactionType: "ADD" },
				orderBy: [{ createdAt: "asc" }, { id: "asc" }],
				select: {
					id: true,
					quantity: true,
					cost: true,
					vatRate: true,
					vatAmount: true,
					billPath: true,
					notes: true,
					recordedByName: true,
					createdAt: true,
					originalQuantity: true,
					editedAt: true,
					editedByName: true,
					voidedAt: true,
					voidedByName: true,
					voidReason: true,
					inventory: { select: { itemName: true, ...UNIT_SELECT } },
				},
			},
		},
	});
	if (!po) return null;

	const number = poNumber(po.id);
	const links = await signedBillUrls(po.deliveries.map((d) => d.billPath ?? ""));

	// One delivery = the transactions written together (they share the bill)
	const deliveries = new Map<string, PoDelivery>();
	const vatParts = new Map<string, NonNullable<ReturnType<typeof storedVat>>[]>();
	for (const t of po.deliveries) {
		const voided = !!t.voidedAt;
		// Voided lines of a delivery are listed apart from the lines that still count
		const key = `${t.billPath ?? t.createdAt.toISOString()}${voided ? "|voided" : ""}`;
		let d = deliveries.get(key);
		if (!d) {
			d = {
				key,
				anchorId: t.id,
				date: dubaiStamp(t.createdAt),
				day: dubaiStamp(t.createdAt).slice(0, 10),
				recordedBy: t.recordedByName,
				lines: [],
				totalCost: 0,
				vat: null,
				billUrl: t.billPath ? (links.get(t.billPath) ?? null) : null,
				hasBill: !!t.billPath,
				notes: deliveryNote(t.notes, number),
				editedBy: t.editedAt ? `${dubaiStamp(t.editedAt)} by ${t.editedByName ?? "-"}` : null,
				voided,
				voidReason: t.voidReason,
				voidedBy: t.voidedAt ? `${dubaiStamp(t.voidedAt)} by ${t.voidedByName ?? "-"}` : null,
			};
			deliveries.set(key, d);
		}
		d.lines.push({ id: t.id, itemName: t.inventory.itemName, unit: unitRef(t.inventory), quantity: t.quantity, cost: t.cost, originalQuantity: t.originalQuantity });
		if (t.editedAt && !d.editedBy) d.editedBy = `${dubaiStamp(t.editedAt)} by ${t.editedByName ?? "-"}`;
		d.totalCost = round2(d.totalCost + (t.cost ?? 0));
		const parts = vatParts.get(d.key) ?? [];
		const sv = storedVat(t.cost, t.vatRate, t.vatAmount);
		if (sv) parts.push(sv);
		vatParts.set(d.key, parts);
	}
	// A delivery shows a VAT breakdown only when every one of its lines has one
	for (const d of deliveries.values()) {
		const parts = vatParts.get(d.key) ?? [];
		if (parts.length > 0 && parts.length === d.lines.length) {
			const sum = sumVat(parts);
			d.vat = { rate: parts[0].rate, net: sum.net, vat: sum.vat };
		}
	}

	const items: PoDetailLine[] = po.items.map((i) => ({
		id: i.id,
		inventoryId: i.inventoryId,
		itemName: i.itemName,
		itemCode: i.itemCode,
		unit: unitRef(i),
		quantity: i.quantity,
		unitPrice: i.unitPrice,
		quantityReceived: i.quantityReceived,
		quantityReturned: i.quantityReturned,
		remaining: Math.max(0, Number((i.quantity - i.quantityReceived).toFixed(3))),
		lineTotal: i.unitPrice !== null ? round2(i.quantity * i.unitPrice) : null,
	}));

	const deliveryList = [...deliveries.values()];
	return {
		id: po.id,
		number,
		status: po.status,
		supplier: {
			id: po.supplier.id,
			name: po.supplier.name,
			contactPerson: po.supplier.contactPerson,
			phone: po.supplier.phone,
			email: po.supplier.email,
			address: po.supplier.address,
			trn: po.supplier.trn,
			isActive: po.supplier.isActive,
		},
		expectedDate: po.expectedDate,
		overdue: isOverdue(po.status, po.expectedDate, todayYmdDubai()),
		notes: po.notes,
		createdByName: po.createdByName,
		createdAt: dubaiStamp(po.createdAt),
		orderedAt: po.orderedAt ? dubaiStamp(po.orderedAt) : null,
		orderedByName: po.orderedByName,
		finishedAt: po.finishedAt ? dubaiStamp(po.finishedAt) : null,
		finishedByName: po.finishedByName,
		finishReason: po.finishReason,
		items,
		...lineTotals(po.items),
		deliveries: deliveryList,
		receivedCost: round2(deliveryList.filter((d) => !d.voided).reduce((s, d) => s + d.totalCost, 0)),
	};
}

/** Stock items for the order form's item picker. */
export async function getPurchaseOrderItemOptions(): Promise<{ id: number; itemName: string; itemCode: string | null; unit: UnitRef; quantity: number; unitPrice: number | null }[]> {
	if (!(await requireInventoryAccess())) return [];
	const rows = await prismaClient.inventory.findMany({
		orderBy: { itemName: "asc" },
		select: { id: true, itemName: true, itemCode: true, ...UNIT_SELECT, quantity: true, unitPrice: true },
	});
	return rows.map(flattenUnit);
}

// ─────────────────────────── Creating and editing ───────────────────────────

export interface PoLineInput {
	inventoryId: number;
	quantity: number;
	unitPrice?: number | null;
}

export interface PoInput {
	supplierId: number;
	expectedDate?: string;
	notes?: string;
	items: PoLineInput[];
}

const poSchema = z.object({
	supplierId: z.number({ invalid_type_error: PO_MESSAGES.supplierRequired, required_error: PO_MESSAGES.supplierRequired }).int(PO_MESSAGES.supplierRequired).positive(PO_MESSAGES.supplierRequired),
	expectedDate: z
		.string()
		.trim()
		.optional()
		.refine((v) => !v || isRealDate(v), PO_MESSAGES.dateInvalid)
		.transform((v) => (v ? v : null)),
	notes: z
		.string()
		.trim()
		.max(1000, "Must be at most 1000 characters long")
		.optional()
		.transform((v) => (v ? v : null)),
	items: z
		.array(
			z.object({
				inventoryId: z.number().int().positive(PO_MESSAGES.itemMissing),
				quantity: z.number({ invalid_type_error: PO_MESSAGES.quantityInvalid }).finite(PO_MESSAGES.quantityInvalid).positive(PO_MESSAGES.quantityInvalid).max(1_000_000, PO_MESSAGES.quantityInvalid),
				unitPrice: z
					.number({ invalid_type_error: PO_MESSAGES.priceInvalid })
					.finite(PO_MESSAGES.priceInvalid)
					.min(0, PO_MESSAGES.priceInvalid)
					.max(MAX_PO_UNIT_PRICE, PO_MESSAGES.priceTooHigh)
					.nullable()
					.optional(),
			}),
			{ required_error: PO_MESSAGES.itemsRequired }
		)
		.min(1, PO_MESSAGES.itemsRequired)
		.max(MAX_PO_LINES, PO_MESSAGES.tooManyLines),
});

type ParsedPo = z.infer<typeof poSchema>;

/** Validates the input and turns each line into a row with the item's name/code/unit snapshot. */
async function prepareOrder(input: PoInput): Promise<{ error: string } | { data: ParsedPo; lines: { inventoryId: number; itemName: string; itemCode: string | null; unit: Unit; customUnitId: number | null; quantity: number; unitPrice: number | null }[] }> {
	const parsed = poSchema.safeParse(input);
	if (!parsed.success) return { error: parsed.error.errors[0].message };
	const data = parsed.data;

	const ids = data.items.map((i) => i.inventoryId);
	if (new Set(ids).size !== ids.length) return { error: PO_MESSAGES.duplicateItem };

	const stock = await prismaClient.inventory.findMany({ where: { id: { in: ids } }, select: { id: true, itemName: true, itemCode: true, ...UNIT_SELECT, customUnitId: true } });
	const byId = new Map(stock.map((s) => [s.id, s]));

	const lines = [];
	for (const l of data.items) {
		const item = byId.get(l.inventoryId);
		if (!item) return { error: PO_MESSAGES.itemMissing };
		if (!isValidQtyForUnit(l.quantity, item)) return { error: PO_MESSAGES.quantityWhole };
		lines.push({
			inventoryId: item.id,
			itemName: item.itemName,
			itemCode: item.itemCode,
			unit: item.unit,
			customUnitId: item.customUnitId,
			quantity: l.quantity,
			unitPrice: l.unitPrice === null || l.unitPrice === undefined ? null : round2(l.unitPrice),
		});
	}
	return { data, lines };
}

/**
 * Inside the transaction that saves order lines: locks the items, re-reads their unit and refuses a line whose unit
 * snapshot is stale (the item's unit was changed after `prepareOrder` read it) or whose quantity the unit doesn't allow.
 * A unit change at the same moment waits for this transaction, or has already happened and is seen here.
 */
async function lockAndCheckLines(tx: Prisma.TransactionClient, lines: { inventoryId: number; quantity: number; unit: Unit; customUnitId: number | null }[]) {
	const ids = lines.map((l) => l.inventoryId);
	await lockInventoryItems(tx, ids);
	const fresh = new Map((await tx.inventory.findMany({ where: { id: { in: ids } }, select: { id: true, ...UNIT_SELECT, customUnitId: true } })).map((i) => [i.id, i]));
	for (const l of lines) {
		const item = fresh.get(l.inventoryId);
		if (!item) throw new PoError(PO_MESSAGES.itemMissing);
		if (item.unit !== l.unit || item.customUnitId !== l.customUnitId) throw new PoError(PO_MESSAGES.unitChanged);
		if (!isValidQtyForUnit(l.quantity, item)) throw new PoError(PO_MESSAGES.quantityWhole);
	}
}

export async function createPurchaseOrder(input: PoInput): Promise<Result & { id?: number }> {
	const actor = await requireInventoryAccess();
	if (!actor) return { success: false, message: PO_MESSAGES.notAuthorized };

	try {
		const prepared = await prepareOrder(input);
		if ("error" in prepared) return { success: false, message: prepared.error };
		const { data, lines } = prepared;

		const supplier = await prismaClient.supplier.findUnique({ where: { id: data.supplierId }, select: { name: true, isActive: true } });
		if (!supplier) return { success: false, message: PO_MESSAGES.supplierRequired };
		if (!supplier.isActive) return { success: false, message: PO_MESSAGES.supplierInactive };

		const po = await prismaClient.$transaction(async (tx) => {
			await lockAndCheckLines(tx, lines);
			return tx.purchaseOrder.create({
				data: {
					supplierId: data.supplierId,
					expectedDate: data.expectedDate,
					notes: data.notes,
					createdByName: actor.name,
					items: { create: lines },
				},
				select: { id: true },
			});
		});

		await logActivity({
			actorId: actor.id,
			action: "PO_CREATE",
			entityType: "PurchaseOrder",
			entityId: po.id,
			details: `${actor.name} created ${poNumber(po.id)} for "${supplier.name}" with ${lines.length} item(s)`,
		});
		revalidatePurchaseOrders();
		return { success: true, message: PO_MESSAGES.created, id: po.id };
	} catch (error) {
		if (error instanceof PoError) return { success: false, message: error.message };
		console.error("Error creating purchase order:", error);
		return { success: false, message: PO_MESSAGES.failed };
	}
}

/**
 * Edit a draft, or an ordered order nothing has been delivered on yet (admin or inventory manager).
 * Once something was delivered (or the order is closed / cancelled) only an admin may edit it:
 * see updateAfterDelivery for what that allows.
 */
export async function updatePurchaseOrder(id: number, input: PoInput): Promise<Result> {
	const actor = await requireInventoryAccess();
	if (!actor) return { success: false, message: PO_MESSAGES.notAuthorized };
	if (!Number.isInteger(id) || id <= 0) return { success: false, message: PO_MESSAGES.notFound };

	try {
		const prepared = await prepareOrder(input);
		if ("error" in prepared) return { success: false, message: prepared.error };
		const { data, lines } = prepared;

		const current = await prismaClient.purchaseOrder.findUnique({ where: { id }, select: { supplierId: true, status: true } });
		if (!current) return { success: false, message: PO_MESSAGES.notFound };
		const supplier = await prismaClient.supplier.findUnique({ where: { id: data.supplierId }, select: { name: true, isActive: true } });
		if (!supplier) return { success: false, message: PO_MESSAGES.supplierRequired };
		// An order may keep a supplier that was deactivated since, but can't switch to one
		if (!supplier.isActive && data.supplierId !== current.supplierId) return { success: false, message: PO_MESSAGES.supplierInactive };

		if (current.status !== "DRAFT" && current.status !== "ORDERED") {
			if (actor.role !== "ADMIN") return { success: false, message: WAREHOUSE_EDIT_MESSAGES.poAdminOnly };
			return await updateAfterDelivery(actor, id, data, lines, supplier.name);
		}

		await prismaClient.$transaction(async (tx) => {
			// Locks the order row; a delivery being received at the same moment waits for us (or we for it)
			const locked = await tx.purchaseOrder.updateMany({
				where: { id, status: { in: ["DRAFT", "ORDERED"] } },
				data: { supplierId: data.supplierId, expectedDate: data.expectedDate, notes: data.notes },
			});
			if (locked.count === 0) throw new PoError(PO_MESSAGES.cannotEdit);
			const delivered = await tx.purchaseOrderItem.count({ where: { purchaseOrderId: id, quantityReceived: { gt: 0 } } });
			if (delivered > 0) throw new PoError(PO_MESSAGES.cannotEdit);
			await lockAndCheckLines(tx, lines);
			await tx.purchaseOrderItem.deleteMany({ where: { purchaseOrderId: id } });
			await tx.purchaseOrderItem.createMany({ data: lines.map((l) => ({ ...l, purchaseOrderId: id })) });
		});

		await logActivity({
			actorId: actor.id,
			action: "PO_UPDATE",
			entityType: "PurchaseOrder",
			entityId: id,
			details: `${actor.name} edited ${poNumber(id)} (${supplier.name}, ${lines.length} item(s))`,
		});
		revalidatePurchaseOrders();
		return { success: true, message: PO_MESSAGES.updated };
	} catch (error) {
		if (error instanceof PoError) return { success: false, message: error.message };
		console.error("Error updating purchase order:", error);
		return { success: false, message: PO_MESSAGES.failed };
	}
}

/**
 * Admin only: edit an order that already had deliveries (or was closed / cancelled).
 * Supplier, expected date, notes and unit prices can always change. Quantities can change too, but never
 * below what was already received, and an item with deliveries can't be removed; new items can be added to an
 * order that is still open. Closed and cancelled orders keep their items and quantities.
 * The status follows (e.g. raising a quantity on a Received order makes it Partly received again).
 */
async function updateAfterDelivery(
	actor: { id: number; name: string },
	id: number,
	data: { supplierId: number; expectedDate: string | null; notes: string | null },
	lines: { inventoryId: number; itemName: string; itemCode: string | null; unit: Unit; customUnitId: number | null; quantity: number; unitPrice: number | null }[],
	supplierName: string
): Promise<Result> {
	const M = WAREHOUSE_EDIT_MESSAGES;
	try {
		const now = new Date();
		const changes = await prismaClient.$transaction(
			async (tx) => {
				// Locks the order row; deliveries and corrections on it wait for us (or we for them)
				const locked = await tx.purchaseOrder.updateMany({
					where: { id, status: { in: ADMIN_ONLY_EDIT_STATUSES } },
					data: { supplierId: data.supplierId, expectedDate: data.expectedDate, notes: data.notes },
				});
				if (locked.count === 0) throw new PoError(PO_MESSAGES.cannotEdit);
				await lockAndCheckLines(tx, lines);
				const po = await tx.purchaseOrder.findUniqueOrThrow({ where: { id }, select: { status: true } });
				const frozen = po.status === "CLOSED" || po.status === "CANCELLED";
				const items = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId: id }, orderBy: { id: "asc" } });
				const submitted = new Map(lines.map((l) => [l.inventoryId, l]));
				const changes: string[] = [];

				for (const item of items) {
					if (item.inventoryId === null) continue; // the stock item was deleted: the line can't be re-saved and stays as it is
					const sub = submitted.get(item.inventoryId);
					if (!sub) {
						if (item.quantityReceived > QTY_EPSILON) throw new PoError(M.poReceivedLine);
						if (frozen) throw new PoError(M.poFrozenLines);
						await tx.purchaseOrderItem.delete({ where: { id: item.id } });
						changes.push(`removed "${item.itemName}"`);
						continue;
					}
					if (sub.quantity < item.quantityReceived - QTY_EPSILON) throw new PoError(M.poReceivedLine);
					const quantityChanged = Math.abs(sub.quantity - item.quantity) > QTY_EPSILON;
					if (frozen && quantityChanged) throw new PoError(M.poFrozenLines);
					if (quantityChanged || sub.unitPrice !== item.unitPrice) {
						await tx.purchaseOrderItem.update({ where: { id: item.id }, data: { quantity: sub.quantity, unitPrice: sub.unitPrice } });
						const parts: string[] = [];
						if (quantityChanged) parts.push(`quantity ${item.quantity} → ${sub.quantity}`);
						if (sub.unitPrice !== item.unitPrice) parts.push(`price ${item.unitPrice ?? "none"} → ${sub.unitPrice ?? "none"} AED`);
						changes.push(`"${item.itemName}": ${parts.join(", ")}`);
					}
				}
				const existing = new Set(items.map((i) => i.inventoryId));
				for (const l of lines) {
					if (existing.has(l.inventoryId)) continue;
					if (frozen) throw new PoError(M.poFrozenLines);
					await tx.purchaseOrderItem.create({ data: { ...l, purchaseOrderId: id } });
					changes.push(`added "${l.itemName}" × ${l.quantity}`);
				}

				const after = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId: id }, select: { quantity: true, quantityReceived: true } });
				const status = derivePoStatus(po.status, after);
				if (status !== po.status) {
					await tx.purchaseOrder.update({
						where: { id },
						data: status === "RECEIVED" ? { status, finishedAt: now, finishedByName: actor.name } : { status, finishedAt: null, finishedByName: null, finishReason: null },
					});
					changes.push(`status ${po.status} → ${status}`);
				}
				return changes;
			},
			{ maxWait: 5000, timeout: 15000 }
		);

		await logActivity({
			actorId: actor.id,
			action: "PO_UPDATE",
			entityType: "PurchaseOrder",
			entityId: id,
			details: `${actor.name} edited ${poNumber(id)} after delivery (${supplierName})${changes.length ? `: ${changes.join("; ")}` : ""}`,
		});
		revalidatePurchaseOrders();
		return { success: true, message: PO_MESSAGES.updated };
	} catch (error) {
		if (error instanceof PoError) return { success: false, message: error.message };
		console.error("Error editing purchase order after delivery:", error);
		return { success: false, message: PO_MESSAGES.failed };
	}
}

// ─────────────────────────── Status changes ───────────────────────────

export async function markPurchaseOrderOrdered(id: number): Promise<Result> {
	const actor = await requireInventoryAccess();
	if (!actor) return { success: false, message: PO_MESSAGES.notAuthorized };
	if (!Number.isInteger(id) || id <= 0) return { success: false, message: PO_MESSAGES.notFound };

	try {
		const changed = await prismaClient.purchaseOrder.updateMany({
			where: { id, status: "DRAFT" },
			data: { status: "ORDERED", orderedAt: new Date(), orderedByName: actor.name },
		});
		if (changed.count === 0) return { success: false, message: PO_MESSAGES.cannotOrder };
		await logActivity({ actorId: actor.id, action: "PO_ORDER", entityType: "PurchaseOrder", entityId: id, details: `${actor.name} marked ${poNumber(id)} as ordered` });
		revalidatePurchaseOrders();
		return { success: true, message: PO_MESSAGES.ordered };
	} catch (error) {
		console.error("Error marking purchase order as ordered:", error);
		return { success: false, message: PO_MESSAGES.failed };
	}
}

const reasonSchema = z
	.string()
	.trim()
	.max(500, "Must be at most 500 characters long")
	.optional()
	.transform((v) => (v ? v : null));

/** Partly delivered, and the rest is not coming. */
export async function closePurchaseOrder(id: number, reason?: string): Promise<Result> {
	const actor = await requireInventoryAccess();
	if (!actor) return { success: false, message: PO_MESSAGES.notAuthorized };
	if (!Number.isInteger(id) || id <= 0) return { success: false, message: PO_MESSAGES.notFound };
	const parsed = reasonSchema.safeParse(reason);
	if (!parsed.success) return { success: false, message: parsed.error.errors[0].message };

	try {
		const changed = await prismaClient.purchaseOrder.updateMany({
			where: { id, status: "PARTIALLY_RECEIVED" },
			data: { status: "CLOSED", finishedAt: new Date(), finishedByName: actor.name, finishReason: parsed.data },
		});
		if (changed.count === 0) return { success: false, message: PO_MESSAGES.cannotClose };
		await logActivity({
			actorId: actor.id,
			action: "PO_CLOSE",
			entityType: "PurchaseOrder",
			entityId: id,
			details: `${actor.name} closed ${poNumber(id)} with items still undelivered${parsed.data ? `: ${parsed.data}` : ""}`,
		});
		revalidatePurchaseOrders();
		return { success: true, message: PO_MESSAGES.closed };
	} catch (error) {
		console.error("Error closing purchase order:", error);
		return { success: false, message: PO_MESSAGES.failed };
	}
}

export async function cancelPurchaseOrder(id: number, reason?: string): Promise<Result> {
	const actor = await requireInventoryAccess();
	if (!actor) return { success: false, message: PO_MESSAGES.notAuthorized };
	if (!Number.isInteger(id) || id <= 0) return { success: false, message: PO_MESSAGES.notFound };
	const parsed = reasonSchema.safeParse(reason);
	if (!parsed.success) return { success: false, message: parsed.error.errors[0].message };

	try {
		// DRAFT / ORDERED only: receiving moves an order out of ORDERED in the same transaction
		const changed = await prismaClient.purchaseOrder.updateMany({
			where: { id, status: { in: ["DRAFT", "ORDERED"] } },
			data: { status: "CANCELLED", finishedAt: new Date(), finishedByName: actor.name, finishReason: parsed.data },
		});
		if (changed.count === 0) return { success: false, message: PO_MESSAGES.cannotCancel };
		await logActivity({
			actorId: actor.id,
			action: "PO_CANCEL",
			entityType: "PurchaseOrder",
			entityId: id,
			details: `${actor.name} cancelled ${poNumber(id)}${parsed.data ? `: ${parsed.data}` : ""}`,
		});
		revalidatePurchaseOrders();
		return { success: true, message: PO_MESSAGES.cancelled };
	} catch (error) {
		console.error("Error cancelling purchase order:", error);
		return { success: false, message: PO_MESSAGES.failed };
	}
}

export async function deletePurchaseOrder(id: number): Promise<Result> {
	const actor = await requireInventoryAccess();
	if (!actor) return { success: false, message: PO_MESSAGES.notAuthorized };
	if (!Number.isInteger(id) || id <= 0) return { success: false, message: PO_MESSAGES.notFound };

	try {
		const po = await prismaClient.purchaseOrder.findUnique({ where: { id }, select: { supplier: { select: { name: true } } } });
		const deleted = await prismaClient.purchaseOrder.deleteMany({ where: { id, status: "DRAFT" } });
		if (deleted.count === 0) return { success: false, message: PO_MESSAGES.cannotDelete };
		await logActivity({
			actorId: actor.id,
			action: "PO_DELETE",
			entityType: "PurchaseOrder",
			entityId: id,
			details: `${actor.name} deleted draft ${poNumber(id)}${po ? ` (${po.supplier.name})` : ""}`,
		});
		revalidatePurchaseOrders();
		return { success: true, message: PO_MESSAGES.deleted };
	} catch (error) {
		console.error("Error deleting purchase order:", error);
		return { success: false, message: PO_MESSAGES.failed };
	}
}

// ─────────────────────────── Receiving a delivery ───────────────────────────

const receiveLinesSchema = z
	.array(
		z.object({
			lineId: z.number().int().positive(),
			quantity: z.number({ invalid_type_error: PO_MESSAGES.quantityInvalid }).finite(PO_MESSAGES.quantityInvalid).min(0, PO_MESSAGES.quantityInvalid),
			cost: z.number({ invalid_type_error: PO_MESSAGES.costInvalid }).finite(PO_MESSAGES.costInvalid).min(0, PO_MESSAGES.costInvalid).max(MAX_PO_LINE_COST, PO_MESSAGES.costTooHigh),
		})
	)
	.max(MAX_PO_LINES);

/**
 * Records a delivery against an order: adds the stock, writes one ADD transaction per
 * item with its cost and the shared bill (so it shows in Restock Costs), and moves
 * the order to Partly received / Received.
 * FormData: purchaseOrderId, lines (JSON: [{ lineId, quantity, cost }]), bill, notes.
 */
export async function receivePurchaseOrderDelivery(formData: FormData): Promise<Result> {
	const actor = await requireInventoryAccess();
	if (!actor) return { success: false, message: PO_MESSAGES.notAuthorized };

	const id = Number(formData.get("purchaseOrderId"));
	if (!Number.isInteger(id) || id <= 0) return { success: false, message: PO_MESSAGES.notFound };

	let rawLines: unknown;
	try {
		rawLines = JSON.parse(String(formData.get("lines") ?? "[]"));
	} catch {
		return { success: false, message: PO_MESSAGES.nothingReceived };
	}
	const parsedLines = receiveLinesSchema.safeParse(rawLines);
	if (!parsedLines.success) return { success: false, message: parsedLines.error.errors[0].message };
	const lines = parsedLines.data.filter((l) => l.quantity > 0);
	if (lines.length === 0) return { success: false, message: PO_MESSAGES.nothingReceived };
	if (new Set(lines.map((l) => l.lineId)).size !== lines.length) return { success: false, message: PO_MESSAGES.duplicateItem };
	// VAT applies to the whole delivery (one bill): the amounts typed are read as including or excluding VAT, and the
	// net / VAT / total of every line is worked out here; never taken from the browser. `cost` stored = VAT-inclusive total.
	const vatRate = vatRateField.safeParse(formData.get("vatRate"));
	if (!vatRate.success) return { success: false, message: vatRate.error.errors[0].message };
	const vatMode = vatModeField.safeParse(formData.get("vatMode"));
	if (!vatMode.success) return { success: false, message: vatMode.error.errors[0].message };
	const pricedLines = lines.map((l) => ({ ...l, vat: computeVat(l.cost, vatMode.data, vatRate.data) }));
	const totalCost = sumVat(pricedLines.map((l) => l.vat)).gross;
	if (totalCost <= 0) return { success: false, message: PO_MESSAGES.costTotalZero };
	if (totalCost > MAX_PO_LINE_COST) return { success: false, message: PO_MESSAGES.costTooHigh };

	const parsedNotes = reasonSchema.safeParse(formData.get("notes") ?? undefined);
	if (!parsedNotes.success) return { success: false, message: parsedNotes.error.errors[0].message };
	const userNote = parsedNotes.data;

	// Cheap checks before uploading the bill
	const po = await prismaClient.purchaseOrder.findUnique({ where: { id }, select: { status: true, supplier: { select: { name: true } } } });
	if (!po) return { success: false, message: PO_MESSAGES.notFound };
	if (!OPEN_PO_STATUSES.includes(po.status)) return { success: false, message: PO_MESSAGES.cannotReceive };

	const bill = formData.get("bill");
	if (!(bill instanceof File) || bill.size === 0) return { success: false, message: PO_MESSAGES.billRequired };
	const uploaded = await uploadBill(bill);
	if ("error" in uploaded) return { success: false, message: uploaded.error === "invalid" ? BILL_MESSAGES.invalidBill : BILL_MESSAGES.billUploadFailed };
	let billPath: string | null = uploaded.path;

	const number = poNumber(id);
	const notes = userNote ? `Received on ${number}: ${userNote}` : `Received on ${number}`;

	try {
		const now = new Date();
		const outcome = await prismaClient.$transaction(
			async (tx) => {
				// Lock the order row first: edits, cancels and other deliveries on it wait for us
				const locked = await tx.purchaseOrder.updateMany({ where: { id, status: { in: OPEN_PO_STATUSES } }, data: { updatedAt: now } });
				if (locked.count === 0) throw new PoError(PO_MESSAGES.cannotReceive);

				const items = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId: id }, include: { customUnit: { select: CUSTOM_UNIT_SELECT } } });
				const byId = new Map(items.map((i) => [i.id, i]));
				// The quantity must fit the item's unit AS IT IS NOW (the line's unit is only a snapshot from when the order was made:
				// an item switched from Meter to Piece with an open 10 m line must not take 2.5 into stock). Lock the items first so a
				// unit change at the same moment either happens before this check or waits for the delivery.
				const itemIds = pricedLines.map((l) => byId.get(l.lineId)?.inventoryId).filter((v): v is number => typeof v === "number");
				await lockInventoryItems(tx, itemIds);
				const currentUnits = new Map((await tx.inventory.findMany({ where: { id: { in: itemIds } }, select: { id: true, ...UNIT_SELECT } })).map((i) => [i.id, i]));
				const received: { itemName: string; unit: UnitRef; quantity: number; cost: number; vatRate: number; vatAmount: number; inventoryId: number }[] = [];

				for (const l of pricedLines) {
					const item = byId.get(l.lineId);
					if (!item) throw new PoError(PO_MESSAGES.notFound);
					if (item.inventoryId === null) throw new PoError(PO_MESSAGES.lineItemDeleted);
					const current = currentUnits.get(item.inventoryId);
					if (!current) throw new PoError(PO_MESSAGES.lineItemDeleted);
					if (!isValidQtyForUnit(l.quantity, current)) throw new PoError(PO_MESSAGES.quantityWhole);
					if (l.quantity > item.quantity - item.quantityReceived + QTY_EPSILON) throw new PoError(PO_MESSAGES.tooMuchReceived);
					received.push({ itemName: item.itemName, unit: unitRef(current), quantity: l.quantity, cost: l.vat.gross, vatRate: l.vat.rate, vatAmount: l.vat.vat, inventoryId: item.inventoryId });
				}

				for (const l of lines) {
					const item = byId.get(l.lineId)!;
					await tx.purchaseOrderItem.update({ where: { id: item.id }, data: { quantityReceived: { increment: l.quantity } } });
					await tx.inventory.update({ where: { id: item.inventoryId! }, data: { quantity: { increment: l.quantity } } });
				}
				await tx.inventoryTransaction.createMany({
					data: received.map((r) => ({
						inventoryId: r.inventoryId,
						quantity: r.quantity,
						transactionType: "ADD" as const,
						notes,
						cost: r.cost,
						vatRate: r.vatRate,
						vatAmount: r.vatAmount,
						billPath,
						recordedByName: actor.name,
						purchaseOrderId: id,
						createdAt: now,
					})),
				});

				const after = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId: id }, select: { quantity: true, quantityReceived: true } });
				const complete = after.every((i) => i.quantityReceived >= i.quantity - QTY_EPSILON);
				await tx.purchaseOrder.update({
					where: { id },
					data: complete ? { status: "RECEIVED", finishedAt: now, finishedByName: actor.name } : { status: "PARTIALLY_RECEIVED" },
				});
				return { complete, received };
			},
			{ maxWait: 5000, timeout: 15000 }
		);
		billPath = null; // saved; keep the file

		await logActivity({
			actorId: actor.id,
			action: "PO_RECEIVE",
			entityType: "PurchaseOrder",
			entityId: id,
			details: `${actor.name} received a delivery on ${number} from "${po.supplier.name}" for ${totalCost} AED incl. VAT (VAT ${vatRate.data}%, amounts entered ${vatMode.data === "INCL" ? "incl." : "excl."} VAT): ${outcome.received
				.map((r) => `${r.itemName} ${r.quantity} ${unitLabel(r.unit)}`)
				.join(", ")}${outcome.complete ? " (order complete)" : ""}`,
		});
		await checkLowStock(outcome.received.map((r) => r.inventoryId));
		revalidatePurchaseOrders(true);
		return { success: true, message: outcome.complete ? PO_MESSAGES.receivedAll : PO_MESSAGES.received };
	} catch (error) {
		if (billPath) await removeBill(billPath);
		if (error instanceof PoError) return { success: false, message: error.message };
		console.error("Error receiving purchase order delivery:", error);
		return { success: false, message: PO_MESSAGES.failed };
	}
}
