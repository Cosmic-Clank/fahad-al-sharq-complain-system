"use server";

import prismaClient from "@/lib/prisma";
import { Prisma } from "@/app/generated/prisma";
import { requireRole } from "@/lib/authz";
import { dubaiDayEnd, dubaiDayStart } from "@/lib/dubai-time";
import { signedBillUrls } from "@/lib/inventory-bills";
import { round2 } from "@/lib/hr-payroll";
import { UNIT_SELECT, unitRef } from "@/lib/inventory-units";
import { restockSummary, storedVat, totalsFromAggregate, type FilsAggregate } from "@/lib/vat";
import { purchaseReturnNumber } from "@/lib/purchase-returns";
import { buildRestockCostWorkbook, workbookToBase64, XLSX_MIME, type RestockCostXlsxRow } from "@/lib/xlsx-reports";
import { poNumber } from "@/lib/purchase-orders";
import { dubaiDayOf, NOT_RESTOCK_NOTES, userNoteOf } from "@/lib/warehouse-edit";
import { LIST_PAGE_CAP, MAX_EXPORT_ROWS_XLSX } from "@/lib/inventory-export";
import { cleanRestockFilters, type RestockCostFilters } from "@/lib/restock-filters";
import type { PdfResult } from "@/app/(auth)/dashboard/admin/hr/hrReportActions";

const DUBAI_OFFSET_MS = 4 * 60 * 60 * 1000;

export type { RestockCostFilters };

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
	/** Plain restocks only: how many live restocks (this one included) carry the same bill file, i.e. were restocked together on
	 *  one invoice ("Restock several items"). 1 = a bill of its own (or no bill). Replacing the bill of one replaces it on all. */
	sharedBillCount: number;
}

export interface RestockCostReport {
	/** Restocks and purchase returns (negative rows), newest first, at most the row cap. Every figure below covers ALL matching rows, not just these. */
	rows: RestockCostRow[];
	/** Rows (restocks + returns) matching the filters, and how many of them `rows` holds; `capped` when some are left out */
	rowsTotal: number;
	rowsShown: number;
	capped: boolean;
	/** Number of restock rows (returns are counted apart) */
	restockCount: number;
	/** Purchase returns in the period, as positive figures: what was deducted from the totals */
	returns: { count: number; total: number; net: number; vat: number };
	/** Net of returns, VAT-inclusive */
	totalCost: number;
	withoutCost: number;
	/** Restocks that have a cost but no VAT breakdown (recorded before VAT was added): their total is in `totalCost`, not in `vat` */
	withoutVat: { count: number; total: number };
	/** Returns (positive figures) of deliveries that have no VAT breakdown: deducted from `totalCost`, not from `vat` */
	returnsWithoutVat: { count: number; total: number };
	/** Sum over the rows that do have a breakdown (net of returns): net + vat = total */
	vat: { rows: number; net: number; vat: number; total: number };
	/** newest month first */
	months: { month: string; restocks: number; returns: number; cost: number; net: number; vat: number; /** rows of the month that have a VAT breakdown */ vatRows: number; /** restocks minus returns that have no breakdown */ withoutVatCost: number }[];
	/** Dates in the filters that were not real calendar days and were ignored */
	ignoredFilters: string[];
}

function requireInventoryAccess() {
	return requireRole(["ADMIN", "INVENTORY_MANAGER"]);
}

/** "Received on PO-00012: note" (older rows used an em dash instead of the colon) → "note" (a plain delivery has no note). Other notes are returned as they are. */
function deliveryNoteOf(notes: string | null, purchaseOrderId: number): string | null {
	if (!notes) return null;
	const prefix = `Received on ${poNumber(purchaseOrderId)}`;
	if (!notes.startsWith(prefix)) return notes;
	return notes.slice(prefix.length).replace(/^\s*[\u2014:]\s*/, "").trim() || null;
}

function dubaiStamp(d: Date): string {
	return new Date(d.getTime() + DUBAI_OFFSET_MS).toISOString().replace("T", " ").slice(0, 16);
}

function rangeOf(filters: RestockCostFilters) {
	const clean = cleanRestockFilters(filters);
	return {
		from: clean.from ? dubaiDayStart(clean.from) : undefined,
		to: clean.to ? dubaiDayEnd(clean.to) : undefined,
		clean,
	};
}

function clampCap(cap: number | undefined, fallback: number): number {
	if (cap === undefined || !Number.isFinite(cap)) return fallback;
	return Math.min(Math.max(1, Math.floor(cap)), MAX_EXPORT_ROWS_XLSX);
}

/** The newest `cap` restocks (or, with `voided`, voided restocks) and purchase returns in the range, as report rows, newest first. */
async function loadRestocks(range: { from?: Date; to?: Date }, cap: number, withBillLinks: boolean, voided = false): Promise<RestockCostRow[]> {
	const { from, to } = range;
	const txs = await prismaClient.inventoryTransaction.findMany({
		where: {
			transactionType: "ADD",
			// Voided restocks are taken out of every total (they are listed apart for the admin)
			voidedAt: voided ? { not: null } : null,
			OR: [{ notes: null }, { notes: { notIn: NOT_RESTOCK_NOTES } }],
			...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
		},
		orderBy: [{ createdAt: "desc" }, { id: "desc" }],
		take: cap,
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
					take: cap,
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

	// Only the bills of the rows that will be shown get a signed link
	const newest = [...txs.map((t) => ({ at: t.createdAt, id: t.id, path: t.billPath ?? "" })), ...returnTxs.map((t) => ({ at: t.createdAt, id: t.id, path: t.purchaseReturn?.creditNotePath ?? "" }))]
		.sort((a, b) => b.at.getTime() - a.at.getTime() || b.id - a.id)
		.slice(0, cap);
	const links = withBillLinks ? await signedBillUrls(newest.map((n) => n.path)) : new Map<string, string>();

	// Plain restocks that share a bill file = one invoice restocked together: count the live lines per file (also those outside the dates)
	const plainBills = [...new Set(txs.filter((t) => t.purchaseOrderId === null && t.billPath).map((t) => t.billPath as string))];
	const sharedCounts = new Map<string, number>();
	if (plainBills.length > 0 && !voided) {
		const grouped = await prismaClient.inventoryTransaction.groupBy({
			by: ["billPath"],
			where: { billPath: { in: plainBills }, purchaseOrderId: null, transactionType: "ADD", voidedAt: null, OR: [{ notes: null }, { notes: { notIn: NOT_RESTOCK_NOTES } }] },
			_count: { _all: true },
		});
		for (const g of grouped) if (g.billPath) sharedCounts.set(g.billPath, g._count._all);
	}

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
			notes: t.purchaseReturn ? `Returned to supplier: ${t.purchaseReturn.reason}` : "Returned to supplier",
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
			sharedBillCount: 1,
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
			editedBy: t.editedAt ? `${dubaiStamp(t.editedAt)} by ${t.editedByName ?? "-"}` : null,
			originalQuantity: t.originalQuantity,
			unitPrice: t.cost !== null && t.quantity > 0 ? round2(t.cost / t.quantity) : null,
			voidedBy: t.voidedAt ? `${dubaiStamp(t.voidedAt)} by ${t.voidedByName ?? "-"}` : null,
			voidReason: t.voidReason,
			hasBill: !!t.billPath,
			billUrl: t.billPath ? (links.get(t.billPath) ?? null) : null,
			kind: "RESTOCK" as const,
			sharedBillCount: t.purchaseOrderId === null && t.billPath ? (sharedCounts.get(t.billPath) ?? 1) : 1,
		};
	});

	// newest first (the Dubai stamp sorts as text), a return and a restock at the same minute keep their id order.
	// `cap` rows of each kind were read, so the newest `cap` of the merged list are all there.
	return [...restockRows, ...returnRows].sort((a, b) => (a.date === b.date ? b.id - a.id : a.date < b.date ? 1 : -1)).slice(0, cap);
}

// ───────────────────────── totals (database aggregates, never from the capped rows) ─────────────────────────

type AggRow = {
	month: string;
	is_return: boolean;
	n: number;
	no_cost: number;
	vat_rows: number;
	vat_total: number;
	vat_vat: number;
	plain_rows: number;
	plain_total: number;
};

/**
 * Per Dubai month and kind (restock / return): row counts and sums in whole fils, over ALL matching rows.
 * Same rules as the row queries: ADD rows that are real restocks (not the opening-stock / old edit notes) and
 * PURCHASE_RETURN rows, voided ones left out. The Dubai month is the stored UTC time + 4 h, as `dubaiStamp` does.
 */
async function loadAggregates(range: { from?: Date; to?: Date }): Promise<AggRow[]> {
	const fromSql = range.from ? Prisma.sql`AND "createdAt" >= ${range.from}` : Prisma.empty;
	const toSql = range.to ? Prisma.sql`AND "createdAt" <= ${range.to}` : Prisma.empty;
	// One Prisma.sql object, not fragments nested in a $queryRaw`...` template: in the dev server the shared client can come
	// from another bundle layer, whose Sql class doesn't recognise these fragments (they became $1 parameters: syntax error).
	return prismaClient.$queryRaw<AggRow[]>(Prisma.sql`
		SELECT
			to_char("createdAt" + interval '4 hours', 'YYYY-MM') AS month,
			("transactionType" = 'PURCHASE_RETURN') AS is_return,
			COUNT(*)::int AS n,
			(COUNT(*) FILTER (WHERE "cost" IS NULL))::int AS no_cost,
			(COUNT(*) FILTER (WHERE "cost" IS NOT NULL AND "vatRate" IS NOT NULL AND "vatAmount" IS NOT NULL))::int AS vat_rows,
			COALESCE(SUM(ROUND("cost"::numeric * 100)) FILTER (WHERE "cost" IS NOT NULL AND "vatRate" IS NOT NULL AND "vatAmount" IS NOT NULL), 0)::float8 AS vat_total,
			COALESCE(SUM(ROUND("vatAmount"::numeric * 100)) FILTER (WHERE "cost" IS NOT NULL AND "vatRate" IS NOT NULL AND "vatAmount" IS NOT NULL), 0)::float8 AS vat_vat,
			(COUNT(*) FILTER (WHERE "cost" IS NOT NULL AND ("vatRate" IS NULL OR "vatAmount" IS NULL)))::int AS plain_rows,
			COALESCE(SUM(ROUND("cost"::numeric * 100)) FILTER (WHERE "cost" IS NOT NULL AND ("vatRate" IS NULL OR "vatAmount" IS NULL)), 0)::float8 AS plain_total
		FROM "InventoryTransaction"
		WHERE "voidedAt" IS NULL ${fromSql} ${toSql}
			AND (
				"transactionType" = 'PURCHASE_RETURN'
				OR ("transactionType" = 'ADD' AND ("notes" IS NULL OR "notes" NOT IN (${Prisma.join(NOT_RESTOCK_NOTES)})))
			)
		GROUP BY 1, 2`);
}

const asAggregate = (rows: AggRow[]): FilsAggregate => ({
	count: rows.reduce((s, r) => s + r.n, 0),
	noCost: rows.reduce((s, r) => s + r.no_cost, 0),
	vatRows: rows.reduce((s, r) => s + r.vat_rows, 0),
	vatTotalFils: rows.reduce((s, r) => s + r.vat_total, 0),
	vatVatFils: rows.reduce((s, r) => s + r.vat_vat, 0),
	plainRows: rows.reduce((s, r) => s + r.plain_rows, 0),
	plainTotalFils: rows.reduce((s, r) => s + r.plain_total, 0),
});

export interface RestockCostSummary {
	restockCount: number;
	returnCount: number;
	withoutCost: number;
	totalCost: number;
	returns: { count: number; total: number; net: number; vat: number };
	withoutVat: { count: number; total: number };
	returnsWithoutVat: { count: number; total: number };
	vat: { rows: number; net: number; vat: number; total: number };
	months: RestockCostReport["months"];
}

function summarize(agg: AggRow[]): RestockCostSummary {
	const restockAgg = agg.filter((r) => !r.is_return);
	const returnAgg = agg.filter((r) => r.is_return);
	const restocks = totalsFromAggregate(asAggregate(restockAgg), 1);
	const returns = totalsFromAggregate(asAggregate(returnAgg), -1);
	const summary = restockSummary(restocks, returns);

	const months = new Set(agg.map((r) => r.month));
	return {
		restockCount: asAggregate(restockAgg).count,
		returnCount: asAggregate(returnAgg).count,
		withoutCost: asAggregate(restockAgg).noCost,
		totalCost: summary.total,
		returns: { count: asAggregate(returnAgg).count, total: -returns.total || 0, net: -returns.vat.net || 0, vat: -returns.vat.vat || 0 },
		withoutVat: summary.withoutVat,
		returnsWithoutVat: summary.returnsWithoutVat,
		vat: summary.vat,
		months: [...months]
			.sort((a, b) => b.localeCompare(a))
			.map((month) => {
				const mr = totalsFromAggregate(asAggregate(restockAgg.filter((r) => r.month === month)), 1);
				const mx = totalsFromAggregate(asAggregate(returnAgg.filter((r) => r.month === month)), -1);
				const t = restockSummary(mr, mx);
				return {
					month,
					restocks: asAggregate(restockAgg.filter((r) => r.month === month)).count,
					returns: asAggregate(returnAgg.filter((r) => r.month === month)).count,
					cost: t.total,
					net: t.vat.net,
					vat: t.vat.vat,
					vatRows: t.vat.rows,
					// restocks without a breakdown minus returns without one (the returns are negative in `mx`)
					withoutVatCost: round2(mr.withoutVat.total + mx.withoutVat.total),
				};
			}),
	};
}

/** Voided restocks in the range (admin only), newest first, at most the page cap. They are not part of any total. */
export async function getVoidedRestocks(filters: RestockCostFilters): Promise<RestockCostRow[]> {
	if (!(await requireRole(["ADMIN"]))) return [];
	return loadRestocks(rangeOf(filters), LIST_PAGE_CAP, false, true);
}

const emptyReport = (): RestockCostReport => ({
	rows: [],
	rowsTotal: 0,
	rowsShown: 0,
	capped: false,
	restockCount: 0,
	returns: { count: 0, total: 0, net: 0, vat: 0 },
	totalCost: 0,
	withoutCost: 0,
	withoutVat: { count: 0, total: 0 },
	returnsWithoutVat: { count: 0, total: 0 },
	vat: { rows: 0, net: 0, vat: 0, total: 0 },
	months: [],
	ignoredFilters: [],
});

async function buildReport(filters: RestockCostFilters, cap: number, withBillLinks: boolean): Promise<{ report: RestockCostReport; summary: RestockCostSummary }> {
	const range = rangeOf(filters);
	const [rows, agg] = await Promise.all([loadRestocks(range, cap, withBillLinks), loadAggregates(range)]);
	const summary = summarize(agg);
	const rowsTotal = summary.restockCount + summary.returnCount;
	return {
		summary,
		report: {
			rows,
			rowsTotal,
			rowsShown: rows.length,
			capped: rows.length < rowsTotal,
			restockCount: summary.restockCount,
			returns: summary.returns,
			totalCost: summary.totalCost,
			withoutCost: summary.withoutCost,
			withoutVat: summary.withoutVat,
			returnsWithoutVat: summary.returnsWithoutVat,
			vat: summary.vat,
			months: summary.months,
			ignoredFilters: range.clean.ignored,
		},
	};
}

/**
 * The newest restocks (and returns) in the range with their cost and bill, and the totals per month.
 * At most `rowCap` rows are returned (the page's default, or up to the export limit); every total is a database
 * aggregate over ALL matching rows, so a capped list never changes a figure, `capped` says it was cut.
 */
export async function getRestockCostReport(filters: RestockCostFilters, rowCap?: number, withBillLinks = true): Promise<RestockCostReport> {
	if (!(await requireInventoryAccess())) return emptyReport();
	return (await buildReport(filters, clampCap(rowCap, LIST_PAGE_CAP), withBillLinks)).report;
}

export async function exportRestockCostsXlsx(filters: RestockCostFilters): Promise<PdfResult> {
	if (!(await requireInventoryAccess())) return { success: false, message: "Not authorized to export reports." };
	const clean = cleanRestockFilters(filters);
	const { report, summary } = await buildReport(clean, MAX_EXPORT_ROWS_XLSX, false);
	const label = clean.from || clean.to ? `${clean.from || "…"} to ${clean.to || "…"}` : "All time";
	const wb = buildRestockCostWorkbook(report.rows, label, {
		summary: { total: summary.totalCost, vat: summary.vat, withoutVat: summary.withoutVat, returnsWithoutVat: summary.returnsWithoutVat },
		returns: { count: summary.returnCount, total: summary.returns.total },
		rowsTotal: report.rowsTotal,
	});
	const suffix = clean.from || clean.to ? `-${clean.from || "start"}-to-${clean.to || "now"}` : "";
	return { success: true, fileName: `restock-costs${suffix}.xlsx`, base64: await workbookToBase64(wb), mime: XLSX_MIME };
}
