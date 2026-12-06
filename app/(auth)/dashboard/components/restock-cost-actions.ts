"use server";

import prismaClient from "@/lib/prisma";
import { requireRole } from "@/lib/authz";
import { dubaiDayEnd, dubaiDayStart } from "@/lib/dubai-time";
import { signedBillUrls } from "@/lib/inventory-bills";
import { round2 } from "@/lib/hr-payroll";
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
	/** Short-lived link to the bill (private bucket), when there is one */
	billUrl: string | null;
}

export interface RestockCostReport {
	rows: RestockCostRow[];
	totalCost: number;
	withoutCost: number;
	/** newest month first */
	months: { month: string; restocks: number; cost: number }[];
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
			inventory: { select: { itemName: true, itemCode: true, unit: true } },
		},
	});

	const links = withBillLinks ? await signedBillUrls(txs.map((t) => t.billPath ?? "")) : new Map<string, string>();

	return txs.map((t) => {
		const date = dubaiStamp(t.createdAt);
		return {
			id: t.id,
			inventoryId: t.inventoryId,
			date,
			month: date.slice(0, 7),
			itemName: t.inventory.itemName,
			itemCode: t.inventory.itemCode,
			quantity: t.quantity,
			unit: t.inventory.unit,
			cost: t.cost,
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
		};
	});
}

/** Voided restocks in the range (admin only), newest first. They are not part of any total. */
export async function getVoidedRestocks(filters: RestockCostFilters): Promise<RestockCostRow[]> {
	if (!(await requireRole(["ADMIN"]))) return [];
	return loadRestocks(filters, false, true);
}

/** Every restock in the range with its cost and bill, plus totals per month. */
export async function getRestockCostReport(filters: RestockCostFilters): Promise<RestockCostReport> {
	if (!(await requireInventoryAccess())) return { rows: [], totalCost: 0, withoutCost: 0, months: [] };
	const rows = await loadRestocks(filters, true);

	const byMonth = new Map<string, { restocks: number; cost: number }>();
	for (const r of rows) {
		const m = byMonth.get(r.month) ?? { restocks: 0, cost: 0 };
		m.restocks += 1;
		m.cost += r.cost ?? 0;
		byMonth.set(r.month, m);
	}

	return {
		rows,
		totalCost: round2(rows.reduce((s, r) => s + (r.cost ?? 0), 0)),
		withoutCost: rows.filter((r) => r.cost === null).length,
		months: [...byMonth.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([month, v]) => ({ month, restocks: v.restocks, cost: round2(v.cost) })),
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
