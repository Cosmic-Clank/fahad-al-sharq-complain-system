"use server";

import prismaClient from "@/lib/prisma";
import { requireRole } from "@/lib/authz";
import { dubaiDayEnd, dubaiDayStart } from "@/lib/dubai-time";
import { signedBillUrls } from "@/lib/inventory-bills";
import { round2 } from "@/lib/hr-payroll";
import { UNIT_SELECT, unitRef } from "@/lib/inventory-units";
import { restockVatTotals, storedVat } from "@/lib/vat";
import { purchaseReturnNumber } from "@/lib/purchase-returns";
import { buildRestockCostWorkbook, workbookToBase64, XLSX_MIME, type RestockCostXlsxRow } from "@/lib/xlsx-reports";
import { poNumber } from "@/lib/purchase-orders";
import { dubaiDayOf, NOT_RESTOCK_NOTES, userNoteOf } from "@/lib/warehouse-edit";
import type { PdfResult } from "@/app/(auth)/dashboard/admin/hr/hrReportActions";

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const DUBAI_OFFSET_MS = 4 * 60 * 60 * 1000;


export interface RestockCostFilters {
	from?: string; // "YYYY-MM-DD"
	to?: string;
}

export interface RestockCostRow extends RestockCostXlsxRow {
	id: number;
	inventoryId: number;
	/** Dubai "YYYY-MM-DD" */
	day: string;
	/** The note as typed (without the "Received on PO-…" prefix), for the admin's edit form */
	userNote: string;
	/** Supplier typed on a restock, or the supplier of the purchase order it was delivered on */
	supplierName: string | null;
	/** Set when this restock is a delivery on a purchase order: it is corrected on the order's page */
	purchaseOrderId: number | null;
	poNumber: string | null;
	/** "Dubai stamp by name" when an admin corrected it; with the quantity first recorded when that changed */
	editedBy: string | null;
	originalQuantity: number | null;
	/** Price per unit = cost / quantity */
	unitPrice: number | null;
	/** "YYYY-MM", Dubai */
	month: string;
	/** Only on voided restocks: "Dubai stamp by name" and why */
	voidedBy?: string | null;
	voidReason?: string | null;
	/** Short-lived link to the bill (private bucket), or for a return the credit note, when there is one */
	billUrl: string | null;
	/** "RETURN" = goods sent back to the supplier: quantity, cost, net and VAT are NEGATIVE, so every total below is net of returns */
	kind: "RESTOCK" | "RETURN";
	/** RETURN rows: "PRT-00012" and the reason given */
	returnNumber?: string;
	returnReason?: string;
}

export interface RestockCostReport {
	/** Restocks and purchase returns (negative rows), newest first */
	rows: RestockCostRow[];
	/** Number of restock rows (returns are counted apart) */
	restockCount: number;
	/** Purchase returns in the period, as positive figures: what was deducted from the totals */
	returns: { count: number; total: number; net: number; vat: number };
	/** Net of returns, VAT-inclusive */
	totalCost: number;
	withoutCost: number;
	/** Restocks that have a cost but no VAT breakdown (recorded before VAT was added): their total is in `totalCost`, not in `vat` */
	withoutVat: { count: number; total: number };
	/** Sum over the restocks that do have a breakdown: net + vat = total */
	vat: { rows: number; net: number; vat: number; total: number };
	/** newest month first */
	months: { month: string; restocks: number; returns: number; cost: number; net: number; vat: number; withoutVatCost: number }[];
}

function requireInventoryAccess() {
	return requireRole(["ADMIN", "INVENTORY_MANAGER"]);
}

/** "Received on PO-00012 — note" → "note" (a plain delivery has no note). Other notes are returned as they are. */
function deliveryNoteOf(notes: string | null, purchaseOrderId: number): string | null {
	if (!notes) return null;
	const prefix = `Received on ${poNumber(purchaseOrderId)}`;
	if (!notes.startsWith(prefix)) return notes;
	return notes.slice(prefix.length).replace(/^\s*—\s*/, "").trim() || null;
}

function dubaiStamp(d: Date): string {
	return new Date(d.getTime() + DUBAI_OFFSET_MS).toISOString().replace("T", " ").slice(0, 16);
}

async function loadRestocks(filters: RestockCostFilters, withBillLinks: boolean, voided = false): Promise<RestockCostRow[]> {
	const from = filters.from && YMD.test(filters.from) ? dubaiDayStart(filters.from) : undefined;
	const to = filters.to && YMD.test(filters.to) ? dubaiDayEnd(filters.to) : undefined;

	const txs = await prismaClient.inventoryTransaction.findMany({
		where: {
			transactionType: "ADD",
			// Voided restocks are taken out of every total (they are listed apart for the admin)
			voidedAt: voided ? { not: null } : null,
			OR: [{ notes: null }, { notes: { notIn: NOT_RESTOCK_NOTES } }],
			...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
		},
		orderBy: [{ createdAt: "desc" }, { id: "desc" }],
		take: 5000,
		select: {
			id: true,
			inventoryId: true,
			quantity: true,
			notes: true,
			cost: true,
			vatRate: true,
			vatAmount: true,
			billPath: true,
			recordedByName: true,
			createdAt: true,
			supplierName: true,
			originalQuantity: true,
			editedAt: true,
			editedByName: true,
			voidedAt: true,
			voidedByName: true,
			voidReason: true,
			purchaseOrderId: true,
			purchaseOrder: { select: { supplier: { select: { name: true } } } },
			inventory: { select: { itemName: true, itemCode: true, ...UNIT_SELECT } },
		},
	});

	// Goods sent back to the supplier: negative rows, so every total of the report is net of them (voided returns don't count)
	const returnTxs =
		voided
			? []
			: await prismaClient.inventoryTransaction.findMany({
					where: { transactionType: "PURCHASE_RETURN", voidedAt: null, ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}) },
					orderBy: [{ createdAt: "desc" }, { id: "desc" }],
					take: 5000,
					select: {
						id: true,
						inventoryId: true,
						quantity: true,
						cost: true,
						vatRate: true,
						vatAmount: true,
						recordedByName: true,
						createdAt: true,
						purchaseOrderId: true,
						purchaseReturnId: true,
						purchaseOrder: { select: { supplier: { select: { name: true } } } },
						purchaseReturn: { select: { reason: true, creditNotePath: true } },
						inventory: { select: { itemName: true, itemCode: true, ...UNIT_SELECT } },
					},
				});

	const links = withBillLinks ? await signedBillUrls([...txs.map((t) => t.billPath ?? ""), ...returnTxs.map((t) => t.purchaseReturn?.creditNotePath ?? "")]) : new Map<string, string>();

	const returnRows: RestockCostRow[] = returnTxs.map((t) => {
		const date = dubaiStamp(t.createdAt);
		const gross = t.cost ?? 0;
		const net = t.vatAmount !== null ? round2(gross - t.vatAmount) : null;
		const credit = t.purchaseReturn?.creditNotePath ?? null;
		return {
			id: t.id,
			inventoryId: t.inventoryId,
			date,
			month: date.slice(0, 7),
			itemName: t.inventory.itemName,
			itemCode: t.inventory.itemCode,
			quantity: 0 - t.quantity, // (0 - x, so a zero VAT doesn't print as -0.00)
			unit: unitRef(t.inventory),
			cost: 0 - gross,
			vatRate: t.vatRate,
			vatAmount: t.vatAmount !== null ? 0 - t.vatAmount : null,
			net: net !== null ? 0 - net : null,
			recordedBy: t.recordedByName,
			notes: t.purchaseReturn ? `Returned to supplier — ${t.purchaseReturn.reason}` : "Returned to supplier",
			day: dubaiDayOf(t.createdAt),
			userNote: "",
			supplierName: t.purchaseOrder?.supplier.name ?? null,
			purchaseOrderId: t.purchaseOrderId,
			poNumber: t.purchaseOrderId !== null ? poNumber(t.purchaseOrderId) : null,
			editedBy: null,
			originalQuantity: null,
			unitPrice: t.quantity > 0 ? round2(gross / t.quantity) : null,
			hasBill: !!credit,
			billUrl: credit ? (links.get(credit) ?? null) : null,
			kind: "RETURN" as const,
			returnNumber: t.purchaseReturnId !== null ? purchaseReturnNumber(t.purchaseReturnId) : undefined,
			returnReason: t.purchaseReturn?.reason,
		};
	});

	const restockRows: RestockCostRow[] = txs.map((t) => {
		const date = dubaiStamp(t.createdAt);
		return {
			id: t.id,
			inventoryId: t.inventoryId,
			date,
			month: date.slice(0, 7),
			itemName: t.inventory.itemName,
			itemCode: t.inventory.itemCode,
			quantity: t.quantity,
			unit: unitRef(t.inventory),
			cost: t.cost,
			vatRate: t.vatRate,
			vatAmount: t.vatAmount,
			net: storedVat(t.cost, t.vatRate, t.vatAmount)?.net ?? null,
			recordedBy: t.recordedByName,
			notes: t.purchaseOrderId !== null ? deliveryNoteOf(t.notes, t.purchaseOrderId) : userNoteOf(t.notes) || null,
			day: dubaiDayOf(t.createdAt),
			userNote: t.purchaseOrderId !== null ? (deliveryNoteOf(t.notes, t.purchaseOrderId) ?? "") : userNoteOf(t.notes),
			supplierName: t.purchaseOrder?.supplier.name ?? t.supplierName,
			purchaseOrderId: t.purchaseOrderId,
			poNumber: t.purchaseOrderId !== null ? poNumber(t.purchaseOrderId) : null,
			editedBy: t.editedAt ? `${dubaiStamp(t.editedAt)} by ${t.editedByName ?? "—"}` : null,
			originalQuantity: t.originalQuantity,
			unitPrice: t.cost !== null && t.quantity > 0 ? round2(t.cost / t.quantity) : null,
			voidedBy: t.voidedAt ? `${dubaiStamp(t.voidedAt)} by ${t.voidedByName ?? "—"}` : null,
			voidReason: t.voidReason,
			hasBill: !!t.billPath,
			billUrl: t.billPath ? (links.get(t.billPath) ?? null) : null,
			kind: "RESTOCK" as const,
		};
	});

	// newest first (the Dubai stamp sorts as text), a return and a restock at the same minute keep their id order
	return [...restockRows, ...returnRows].sort((a, b) => (a.date === b.date ? b.id - a.id : a.date < b.date ? 1 : -1));
}

/** Voided restocks in the range (admin only), newest first. They are not part of any total. */
export async function getVoidedRestocks(filters: RestockCostFilters): Promise<RestockCostRow[]> {
	if (!(await requireRole(["ADMIN"]))) return [];
	return loadRestocks(filters, false, true);
}

/** Every restock in the range with its cost and bill, plus totals per month. */
export async function getRestockCostReport(filters: RestockCostFilters): Promise<RestockCostReport> {
	if (!(await requireInventoryAccess())) return { rows: [], restockCount: 0, returns: { count: 0, total: 0, net: 0, vat: 0 }, totalCost: 0, withoutCost: 0, withoutVat: { count: 0, total: 0 }, vat: { rows: 0, net: 0, vat: 0, total: 0 }, months: [] };
	const rows = await loadRestocks(filters, true);

	const byMonth = new Map<string, typeof rows>();
	for (const r of rows) {
		const m = byMonth.get(r.month) ?? [];
		m.push(r);
		byMonth.set(r.month, m);
	}

	const totals = restockVatTotals(rows);
	const restocks = rows.filter((r) => r.kind === "RESTOCK");
	const returned = restockVatTotals(rows.filter((r) => r.kind === "RETURN"));

	return {
		rows,
		restockCount: restocks.length,
		returns: { count: rows.length - restocks.length, total: -returned.total, net: -returned.vat.net, vat: -returned.vat.vat },
		totalCost: totals.total,
		withoutCost: restocks.filter((r) => r.cost === null).length,
		withoutVat: totals.withoutVat,
		vat: totals.vat,
		months: [...byMonth.entries()]
			.sort((a, b) => b[0].localeCompare(a[0]))
			.map(([month, list]) => {
				const t = restockVatTotals(list);
				return { month, restocks: list.filter((r) => r.kind === "RESTOCK").length, returns: list.filter((r) => r.kind === "RETURN").length, cost: t.total, net: t.vat.net, vat: t.vat.vat, withoutVatCost: t.withoutVat.total };
			}),
	};
}

export async function exportRestockCostsXlsx(filters: RestockCostFilters): Promise<PdfResult> {
	if (!(await requireInventoryAccess())) return { success: false, message: "Not authorized to export reports." };
	const rows = await loadRestocks(filters, false);
	const label = filters.from || filters.to ? `${filters.from || "…"} to ${filters.to || "…"}` : "All time";
	const wb = buildRestockCostWorkbook(rows, label);
	const suffix = filters.from || filters.to ? `-${filters.from || "start"}-to-${filters.to || "now"}` : "";
	return { success: true, fileName: `restock-costs${suffix}.xlsx`, base64: await workbookToBase64(wb), mime: XLSX_MIME };
}
