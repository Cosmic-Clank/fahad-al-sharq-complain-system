"use server";

import { requireRole } from "@/lib/authz";
import { EXPORT_MESSAGES, inventoryExportSchema, MAX_EXPORT_ROWS_PDF, MAX_EXPORT_ROWS_XLSX } from "@/lib/inventory-export";
import {
	buildItemsTable,
	buildLowStockTable,
	buildPurchaseOrdersTable,
	buildPurchaseReturnsTable,
	buildRequestsTable,
	buildRestockCostsTable,
	buildReturnsTable,
	buildTransactionsTable,
} from "@/lib/inventory-export-tables";
import { exportFileName, PDF_MIME, tableToPdfBase64, tableToXlsxBase64, XLSX_MIME, type ExportTable } from "@/lib/table-export";
import type { PdfResult } from "@/app/(auth)/dashboard/admin/hr/hrReportActions";

/**
 * Download one inventory list as PDF or Excel with the filters the page is showing (all matching rows).
 * ADMIN and INVENTORY_MANAGER only — the same people who can open these pages.
 * `input` is validated here: it comes from the browser.
 */
export async function exportInventoryList(input: unknown): Promise<PdfResult> {
	if (!(await requireRole(["ADMIN", "INVENTORY_MANAGER"]))) return { success: false, message: EXPORT_MESSAGES.notAuthorized };
	const parsed = inventoryExportSchema.safeParse(input);
	if (!parsed.success) return { success: false, message: EXPORT_MESSAGES.invalid };
	const req = parsed.data;

	// Lists that cut their newest rows read up to what the chosen file can hold
	const limit = req.format === "pdf" ? MAX_EXPORT_ROWS_PDF : MAX_EXPORT_ROWS_XLSX;

	try {
		let table: ExportTable;
		switch (req.kind) {
			case "items":
				table = await buildItemsTable(req);
				break;
			case "low-stock":
				table = await buildLowStockTable();
				break;
			case "transactions":
				table = await buildTransactionsTable(req);
				break;
			case "requests":
				table = await buildRequestsTable(req, limit);
				break;
			case "returns":
				table = await buildReturnsTable(req, limit);
				break;
			case "purchase-orders":
				table = await buildPurchaseOrdersTable(req, limit);
				break;
			case "purchase-returns":
				table = await buildPurchaseReturnsTable(req, limit);
				break;
			case "restock-costs":
				// Excel already has its own sheet (exportRestockCostsXlsx), only the PDF goes through here
				if (req.format !== "pdf") return { success: false, message: EXPORT_MESSAGES.invalid };
				table = await buildRestockCostsTable(req, limit);
				break;
		}

		if (table.rows.length > MAX_EXPORT_ROWS_XLSX) return { success: false, message: EXPORT_MESSAGES.tooManyXlsx };
		if (req.format === "pdf") {
			if (table.rows.length > MAX_EXPORT_ROWS_PDF) return { success: false, message: EXPORT_MESSAGES.tooManyPdf };
			return { success: true, fileName: exportFileName(table, "pdf"), base64: await tableToPdfBase64(table), mime: PDF_MIME };
		}
		return { success: true, fileName: exportFileName(table, "xlsx"), base64: await tableToXlsxBase64(table), mime: XLSX_MIME };
	} catch (error) {
		console.error("Inventory export failed:", error);
		return { success: false, message: EXPORT_MESSAGES.failed };
	}
}
