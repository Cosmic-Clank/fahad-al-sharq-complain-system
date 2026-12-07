// What each inventory list exports: its filters -> an ExportTable (see lib/table-export.ts).
// Server only. NO authorization here: the caller (`exportInventoryList`) has already checked the role.
// Columns follow the page; filtering mirrors what the page does (some pages filter in the browser, so the
// same rules are applied here on the server to every matching row).
import prismaClient from "@/lib/prisma";
import { formatQty, UNIT_SELECT, WITH_UNIT } from "@/lib/inventory-units";
import { formatDubaiDateTime, dubaiDateString } from "@/lib/dubai-time";
import { descendantIds, pathMap, type ItemGroupFlat } from "@/lib/item-groups";
import { isLowStock } from "@/lib/low-stock-shared";
import { matchesItemSearch, parseItemSearch } from "@/lib/item-search";
import { requestDetailText, requestRefText, signedQtyText, toTxnRequestLink, typeLabel, TXN_REQUEST_SELECT, TYPE_FILTERS } from "@/lib/inventory-transactions";
import { formatYmd } from "@/lib/stock-adjustment";
import { buildRequestEntries, STATUS_LABEL } from "@/lib/inventory-request-groups";
import { isInRange, resolveRange } from "@/lib/request-date-range";
import { splitRejection } from "@/lib/inventory-requests";
import { requestBuildingLabel } from "@/lib/inventory-requests";
import { STOCK_LABEL } from "@/lib/inventory-request-building";
import { RETURN_STATUS_LABEL } from "@/lib/inventory-return";
import { PO_FILTERS, PO_STATUS_LABELS, poNumber, type PoFilter } from "@/lib/purchase-orders";
import { cappedNotice, MAX_EXPORT_ROWS_XLSX } from "@/lib/inventory-export";
import type { ExportTable } from "@/lib/table-export";
import { getLowStockRows } from "@/app/(auth)/dashboard/components/low-stock-actions";
import { getInventoryRequestList } from "@/app/(auth)/dashboard/components/inventory-request-approval-actions";
import { getInventoryReturnList } from "@/app/(auth)/dashboard/components/inventory-return-actions";
import { getPurchaseOrderList } from "@/app/(auth)/dashboard/components/purchase-order-actions";
import { getRestockCostReport } from "@/app/(auth)/dashboard/components/restock-cost-actions";
import { getPurchaseReturns, getPurchaseReturnsSummary } from "@/app/(auth)/dashboard/components/purchase-return-actions";

const dt = (d: Date | string | null | undefined) => (d ? formatDubaiDateTime(new Date(d)) : "");
const aed = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ───────────────────────────── All Items ─────────────────────────────

export async function buildItemsTable(f: { q?: string; group?: string }): Promise<ExportTable> {
	const q = parseItemSearch(f.q);
	const [items, groups] = await Promise.all([
		prismaClient.inventory.findMany({ orderBy: { createdAt: "desc" }, ...WITH_UNIT }),
		prismaClient.itemGroup.findMany({ select: { id: true, name: true, parentId: true, sortOrder: true } }) as Promise<ItemGroupFlat[]>,
	]);
	const paths = pathMap(groups);

	// Same rules as the table on the page: "none" = ungrouped, a group id includes its subgroups, anything else = all
	let groupLabel = "All items";
	let inGroup = (_groupId: number | null) => true;
	if (f.group === "none") {
		groupLabel = "Not in any group";
		inGroup = (id) => id === null;
	} else if (f.group && groups.some((g) => String(g.id) === f.group)) {
		const ids = descendantIds(groups, Number(f.group));
		groupLabel = `${paths.get(Number(f.group)) ?? f.group} (and its subgroups)`;
		inGroup = (id) => id !== null && ids.has(id);
	}

	const rows = items
		.filter((i) => inGroup(i.groupId) && matchesItemSearch(q, i.itemName, i.itemCode))
		.map((i) => [
			i.id,
			i.itemName,
			i.itemCode,
			i.category,
			i.groupId !== null ? (paths.get(i.groupId) ?? null) : null,
			i.description,
			formatQty(i.quantity, i),
			isLowStock(i.quantity, i.minQuantity) ? "Low" : null,
			i.unitPrice,
			i.supplier,
			i.location,
			i.division === "DUBAI" ? "Dubai" : "Sharjah",
			dubaiDateString(i.createdAt),
			dubaiDateString(i.updatedAt),
		]);

	return {
		title: "Inventory — All Items",
		fileBase: "inventory-items",
		filters: [`Search: ${q ?? "none"}`, `Group: ${groupLabel}`],
		landscape: true,
		columns: [
			{ header: "ID", weight: 0.6 },
			{ header: "Item Name", weight: 3 },
			{ header: "Item Code", weight: 1.4 },
			{ header: "Category", weight: 1.4 },
			{ header: "Group", weight: 1.8 },
			{ header: "Description", weight: 3 },
			{ header: "Quantity", weight: 1.2, align: "right" },
			{ header: "Low stock", weight: 0.9 },
			{ header: "Unit Price (AED)", weight: 1.2, align: "right", money: true },
			{ header: "Supplier", weight: 1.4 },
			{ header: "Location", weight: 1.2 },
			{ header: "Division", weight: 1 },
			{ header: "Created At", weight: 1.4 },
			{ header: "Updated At", weight: 1.4 },
		],
		rows,
	};
}

// ───────────────────────────── Low Stock ─────────────────────────────

export async function buildLowStockTable(): Promise<ExportTable> {
	const low = await getLowStockRows();
	return {
		title: "Inventory — Low Stock",
		fileBase: "inventory-low-stock",
		filters: ["Items at or below their minimum stock level"],
		landscape: true,
		columns: [
			{ header: "Item", weight: 3 },
			{ header: "Item Code", weight: 1.4 },
			{ header: "Category", weight: 1.4 },
			{ header: "In stock", weight: 1.2, align: "right" },
			{ header: "Minimum", weight: 1.2, align: "right" },
			{ header: "Shortfall", weight: 1.2, align: "right" },
			{ header: "On order", weight: 2.4 },
			{ header: "Suggested order", weight: 1.6, align: "right" },
		],
		rows: low.map((r) => [
			r.itemName,
			r.itemCode,
			r.category,
			formatQty(r.quantity, r.unit),
			formatQty(r.minQuantity, r.unit),
			r.shortfall > 0 ? formatQty(r.shortfall, r.unit) : "—",
			r.openOrders.length ? r.openOrders.map((o) => `${formatQty(o.remaining, r.unit)} on ${poNumber(o.id)}`).join("; ") : "—",
			r.suggested > 0 ? formatQty(r.suggested, r.unit) : "Covered by open orders",
		]),
	};
}

// ───────────────────────────── Transactions ─────────────────────────────

export async function buildTransactionsTable(f: { type?: string; request?: number }): Promise<ExportTable> {
	const type = TYPE_FILTERS.find((t) => t.value !== "" && t.value === f.type)?.value ?? "";
	const requestId = f.request && Number.isInteger(f.request) && f.request > 0 ? f.request : null;
	const txns = await prismaClient.inventoryTransaction.findMany({
		...(type || requestId ? { where: { ...(type ? { transactionType: type } : {}), ...(requestId ? { requestId } : {}) } } : {}),
		orderBy: { createdAt: "desc" },
		// one more than we will export, so the caller can tell "too many" without loading everything
		take: MAX_EXPORT_ROWS_XLSX + 1,
		include: {
			inventory: { select: { itemName: true, itemCode: true, ...UNIT_SELECT } },
			employee: { select: { fullName: true, username: true } },
			request: { select: TXN_REQUEST_SELECT },
		},
	});

	const rows = txns.map((t) => {
		const unit = t.inventory;
		const notes: string[] = [];
		if (t.voidedAt) notes.push(`Voided ${dt(t.voidedAt)} by ${t.voidedByName ?? "—"}${t.voidReason ? ` — ${t.voidReason}` : ""}`);
		if (t.editedAt && !t.voidedAt) {
			notes.push(`Corrected ${dt(t.editedAt)} by ${t.editedByName ?? "—"}${t.originalQuantity !== null ? ` (quantity was ${formatQty(t.originalQuantity, unit)})` : ""}`);
		}
		if (t.transactionType === "ADJUST") {
			if (t.quantityBefore !== null && t.quantityAfter !== null) notes.push(`${formatQty(t.quantityBefore, unit)} -> ${formatQty(t.quantityAfter, unit)}`);
			notes.push(`Reason: ${t.reason || "-"}`);
			notes.push(`Adjustment date: ${t.adjustmentDate ? formatYmd(t.adjustmentDate) : "-"}`);
		} else {
			notes.push(t.notes || "-");
		}
		// stock that left because of an approved request: which request, and where / for whom it went
		const link = toTxnRequestLink(t.request, STOCK_LABEL);
		if (link) notes.push(requestDetailText(link));
		return [
			dt(t.createdAt),
			t.inventory?.itemName || "Unknown item",
			t.inventory?.itemCode ?? null,
			typeLabel(t.transactionType),
			signedQtyText(t.transactionType, t.quantity, unit) + (t.voidedAt ? " (voided)" : ""),
			link ? requestRefText(link) : null,
			t.employee ? `${t.employee.fullName} (@${t.employee.username})` : (t.recordedByName ?? "-"),
			notes.join(" | "),
		];
	});

	return {
		title: "Inventory — All Transactions",
		fileBase: "inventory-transactions",
		filters: [`Type: ${TYPE_FILTERS.find((t) => t.value === type)?.label ?? "All"}`, ...(requestId ? [`Request: #${requestId}`] : [])],
		landscape: true,
		columns: [
			{ header: "Date", weight: 1.7 },
			{ header: "Item", weight: 3 },
			{ header: "Item Code", weight: 1.3 },
			{ header: "Type", weight: 1.2 },
			{ header: "Qty", weight: 1.3, align: "right" },
			{ header: "Request", weight: 1.5 },
			{ header: "Employee / Recorded by", weight: 2.2 },
			{ header: "Notes", weight: 4 },
		],
		rows,
	};
}

// ───────────────────────────── Requests ─────────────────────────────

export async function buildRequestsTable(f: { status: string; range?: string; from?: string; to?: string }, limit: number): Promise<ExportTable> {
	const range = resolveRange({ range: f.range, from: f.from, to: f.to });
	// The newest `limit` request lines (plus every pending one): when there are more requests than that, the file says so
	const list = await getInventoryRequestList(limit);
	const entries = buildRequestEntries(list.rows).filter((e) => isInRange(e.createdAt, range) && (f.status === "ALL" || e.status === f.status));

	// One row per item line; the lines of one request are together and share its number (G = several items, R = single)
	const rows = entries.flatMap((e) =>
		e.lines.map((l) => {
			const { notes, rejection } = splitRejection(l.notes);
			return [
				e.key.toUpperCase(),
				dt(l.createdAt),
				l.employee.fullName,
				requestBuildingLabel(l),
				l.technicianName,
				l.inventory.itemName,
				l.inventory.itemCode,
				formatQty(l.quantity, l.inventory),
				l.status,
				l.approver ? `${l.approver.fullName}${l.approvedAt ? ` (${dt(l.approvedAt)})` : ""}` : null,
				l.reason,
				notes,
				rejection,
			];
		}),
	);

	return {
		title: "Inventory — Requests",
		fileBase: "inventory-requests",
		filters: [`Status: ${f.status === "ALL" ? "All requests" : (STATUS_LABEL[f.status as keyof typeof STATUS_LABEL] ?? f.status)}`, `Period: ${range.label}`, `Requests: ${entries.length}, item lines: ${rows.length}`, ...(list.shown < list.total ? [`${cappedNotice("requests", list.shown, list.total)} Only these were searched for the filters above.`] : [])],
		landscape: true,
		columns: [
			{ header: "Request", weight: 0.9 },
			{ header: "Requested on", weight: 1.7 },
			{ header: "Requested by", weight: 1.6 },
			{ header: "Building", weight: 2 },
			{ header: "For", weight: 1.3 },
			{ header: "Item", weight: 2.6 },
			{ header: "Item Code", weight: 1.2 },
			{ header: "Quantity", weight: 1.2, align: "right" },
			{ header: "Status", weight: 1.1 },
			{ header: "Reviewed by", weight: 2 },
			{ header: "Reason", weight: 2 },
			{ header: "Notes", weight: 2 },
			{ header: "Rejection reason", weight: 2 },
		],
		rows,
	};
}

// ───────────────────────────── Returns ─────────────────────────────

export async function buildReturnsTable(f: { status: string; range?: string; from?: string; to?: string }, limit: number): Promise<ExportTable> {
	const range = resolveRange({ range: f.range, from: f.from, to: f.to });
	const list = await getInventoryReturnList(limit);
	const returns = list.rows.filter((r) => isInRange(r.createdAt, range) && (f.status === "ALL" || r.status === f.status));

	const rows = returns.flatMap((r) =>
		r.items.map((i) => [
			`#${r.id}`,
			dt(r.createdAt),
			r.employee.fullName,
			i.inventory.itemName,
			i.inventory.itemCode,
			formatQty(i.quantity, i.inventory),
			i.quantityReceived !== null ? formatQty(i.quantityReceived, i.inventory) : null,
			RETURN_STATUS_LABEL[r.status as keyof typeof RETURN_STATUS_LABEL] ?? r.status,
			r.decidedBy ? `${r.decidedBy.fullName}${r.decidedAt ? ` (${dt(r.decidedAt)})` : ""}` : null,
			r.recordedBy ? `Recorded at the counter by ${r.recordedBy.fullName}` : null,
			r.reason,
			r.decisionNote,
		]),
	);

	return {
		title: "Inventory — Returns from Technicians",
		fileBase: "inventory-returns",
		filters: [`Status: ${f.status === "ALL" ? "All returns" : (RETURN_STATUS_LABEL[f.status as keyof typeof RETURN_STATUS_LABEL] ?? f.status)}`, `Period: ${range.label}`, `Returns: ${returns.length}, item lines: ${rows.length}`, ...(list.rows.length < list.total ? [`${cappedNotice("returns", list.rows.length, list.total)} Only these were searched for the filters above.`] : [])],
		landscape: true,
		columns: [
			{ header: "Return", weight: 0.8 },
			{ header: "Sent on", weight: 1.7 },
			{ header: "Technician", weight: 1.7 },
			{ header: "Item", weight: 2.8 },
			{ header: "Item Code", weight: 1.2 },
			{ header: "Handed back", weight: 1.2, align: "right" },
			{ header: "Received", weight: 1.2, align: "right" },
			{ header: "Status", weight: 1 },
			{ header: "Decided by", weight: 2 },
			{ header: "Recorded", weight: 1.8 },
			{ header: "Technician's note", weight: 2 },
			{ header: "Decision note", weight: 2 },
		],
		rows,
	};
}

// ───────────────────────────── Purchase Orders ─────────────────────────────

export async function buildPurchaseOrdersTable(f: { status: string; supplier?: number }, limit: number): Promise<ExportTable> {
	const filter: PoFilter = PO_FILTERS.some((p) => p.value === f.status) ? (f.status as PoFilter) : "all";
	const [list, supplier] = await Promise.all([
		getPurchaseOrderList(filter, f.supplier, limit),
		f.supplier ? prismaClient.supplier.findUnique({ where: { id: f.supplier }, select: { name: true } }) : Promise.resolve(null),
	]);

	return {
		title: "Inventory — Purchase Orders",
		fileBase: "purchase-orders",
		filters: [`Status: ${PO_FILTERS.find((p) => p.value === filter)?.label ?? "All"}`, `Supplier: ${supplier?.name ?? "All suppliers"}`],
		summary: [
			...(list.matching > list.rows.length ? [`${cappedNotice("orders", list.rows.length, list.matching)} Narrow the status / supplier filters to list the others.`] : []),
			`Drafts: ${list.counts.draft} · Open: ${list.counts.open} · Overdue: ${list.counts.overdue} · Still to be delivered (at order prices): AED ${aed(list.valueOnOrder)}`,
		],
		landscape: false,
		columns: [
			{ header: "Order", weight: 1.1 },
			{ header: "Supplier", weight: 2.2 },
			{ header: "Status", weight: 1.3 },
			{ header: "Items", weight: 1.9 },
			{ header: "Total (AED)", weight: 1.4, align: "right", money: true },
			{ header: "Price note", weight: 1.3 },
			{ header: "Delivery by", weight: 1.5 },
			{ header: "Created", weight: 1.5 },
		],
		rows: list.rows.map((r) => [
			r.number,
			r.supplierName,
			PO_STATUS_LABELS[r.status],
			r.status === "PARTIALLY_RECEIVED" || r.status === "CLOSED" ? `${r.itemsReceived} of ${r.itemCount} items fully delivered` : r.itemCount,
			r.total,
			r.total !== null && r.hasUnpricedLines ? "some items unpriced" : null,
			r.expectedDate ? `${r.expectedDate}${r.overdue ? " · overdue" : ""}` : null,
			r.createdAt,
		]),
	};
}

// ───────────────────────────── Restock Costs (PDF; Excel has its own sheet) ─────────────────────────────

export async function buildRestockCostsTable(f: { from?: string; to?: string }, limit: number): Promise<ExportTable> {
	// The newest `limit` rows; every figure of the summary is a database aggregate over ALL rows of the period
	const report = await getRestockCostReport({ from: f.from, to: f.to }, limit, false);
	const period = f.from || f.to ? `${f.from || "…"} to ${f.to || "…"}` : "All time";
	return {
		title: "Inventory — Restock Costs",
		fileBase: "restock-costs",
		filters: [`Period: ${period}`],
		summary: [
			...(report.capped ? [`${cappedNotice("rows", report.rowsShown, report.rowsTotal)} The totals below cover all ${report.rowsTotal.toLocaleString("en-US")} rows. Narrow the dates, or use Download Excel on the page (up to ${MAX_EXPORT_ROWS_XLSX.toLocaleString("en-US")} rows).`] : []),
			`Total material cost incl. VAT${report.returns.count > 0 ? ", net of returns" : ""}: AED ${aed(report.totalCost)} · Restocks: ${report.restockCount} · Without a recorded cost: ${report.withoutCost}`,
			...(report.returns.count > 0
				? [`Purchases AED ${aed(report.totalCost + report.returns.total)} minus ${report.returns.count} return line(s) to suppliers AED ${aed(report.returns.total)} (shown as negative rows)`]
				: []),
			report.vat.rows > 0 ? `Net (before VAT): AED ${aed(report.vat.net)} · VAT: AED ${aed(report.vat.vat)} (for the ${report.vat.rows} rows that have a VAT breakdown)` : "No VAT breakdown recorded in this period",
			...(report.withoutVat.count > 0 ? [`${report.withoutVat.count} older restock(s) (AED ${aed(report.withoutVat.total)}) were recorded before VAT was added: only their total is known.`] : []),
			...(report.returnsWithoutVat.count > 0 ? [`${report.returnsWithoutVat.count} return(s) of such older deliveries (AED ${aed(report.returnsWithoutVat.total)}) have no VAT breakdown either: deducted from the total only.`] : []),
		],
		landscape: true,
		columns: [
			{ header: "Date", weight: 1.5 },
			{ header: "Type", weight: 1.3 },
			{ header: "Item", weight: 3 },
			{ header: "Item Code", weight: 1.2 },
			{ header: "Quantity", weight: 1.2, align: "right" },
			{ header: "Net (AED)", weight: 1.2, align: "right", money: true },
			{ header: "VAT (AED)", weight: 1.1, align: "right", money: true },
			{ header: "Total (AED)", weight: 1.3, align: "right", money: true },
			{ header: "Per unit incl. VAT", weight: 1.3, align: "right", money: true },
			{ header: "Supplier / order", weight: 2 },
			{ header: "Recorded by", weight: 1.5 },
			{ header: "Notes", weight: 2 },
		],
		rows: report.rows.map((r) => [
			r.date,
			r.kind === "RETURN" ? `Return to supplier${r.returnNumber ? ` ${r.returnNumber}` : ""}` : "Restock",
			r.itemName,
			r.itemCode,
			formatQty(r.quantity, r.unit),
			r.net,
			r.vatAmount,
			r.cost,
			r.unitPrice,
			[r.supplierName, r.poNumber].filter(Boolean).join(" · ") || null,
			r.recordedBy,
			r.notes,
		]),
	};
}

// ───────────────────────────── Purchase Returns ─────────────────────────────

export async function buildPurchaseReturnsTable(f: { from?: string; to?: string }, limit: number): Promise<ExportTable> {
	// The newest `limit` returns; counts and totals are database aggregates over ALL returns of the period
	const [returns, totals] = await Promise.all([getPurchaseReturns({ from: f.from, to: f.to }, limit), getPurchaseReturnsSummary({ from: f.from, to: f.to })]);
	const period = f.from || f.to ? `${f.from || "…"} to ${f.to || "…"}` : "All time";

	// One row per item line; the lines of one return share its number
	const rows = returns.flatMap((r) =>
		r.items.map((i) => [
			r.number,
			r.returnDate,
			r.poNumber,
			r.supplierName,
			i.itemName,
			i.itemCode,
			formatQty(i.quantity, i.unit),
			i.net,
			i.vatAmount,
			i.cost,
			r.reason,
			r.hasCreditNote ? "Yes" : "No",
			`${r.recordedByName} (${r.recordedAt})`,
			r.voided ? `Voided ${r.voidedBy ?? ""}${r.voidReason ? ` — ${r.voidReason}` : ""}` : null,
		]),
	);

	return {
		title: "Inventory — Purchase Returns",
		fileBase: "purchase-returns",
		filters: [`Return date: ${period}`],
		summary: [
			...(returns.length < totals.rowsTotal ? [`${cappedNotice("returns", returns.length, totals.rowsTotal)} The totals below cover all of them. Narrow the dates to list the others.`] : []),
			`Returns: ${totals.liveCount}${totals.voidedCount > 0 ? ` (+ ${totals.voidedCount} voided, not counted)` : ""} · Credited incl. VAT: AED ${aed(totals.total)}`,
			totals.vatItems > 0 ? `Net (before VAT): AED ${aed(totals.net)} · VAT: AED ${aed(totals.vat)} (lines with a VAT breakdown)` : "No VAT breakdown on these returns",
		],
		landscape: true,
		columns: [
			{ header: "Return", weight: 1 },
			{ header: "Return date", weight: 1.1 },
			{ header: "Order", weight: 1 },
			{ header: "Supplier", weight: 1.8 },
			{ header: "Item", weight: 2.6 },
			{ header: "Item Code", weight: 1.1 },
			{ header: "Quantity", weight: 1.1, align: "right" },
			{ header: "Net (AED)", weight: 1.1, align: "right", money: true },
			{ header: "VAT (AED)", weight: 1, align: "right", money: true },
			{ header: "Total (AED)", weight: 1.1, align: "right", money: true },
			{ header: "Reason", weight: 2.2 },
			{ header: "Credit note", weight: 0.9 },
			{ header: "Recorded by", weight: 1.8 },
			{ header: "Voided", weight: 1.8 },
		],
		rows,
	};
}
