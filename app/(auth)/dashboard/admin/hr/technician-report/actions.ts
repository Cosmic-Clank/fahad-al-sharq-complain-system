"use server";

import { requireHrAccess } from "@/lib/authz";
import { compileTechnicianReport } from "@/lib/technician-report-server";
import { reportToFile } from "@/lib/technician-report-files";
import { MAX_PDF_JOB_ROWS } from "@/lib/technician-report";
import type { PdfResult } from "../hrReportActions";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

async function exportReport(input: unknown, format: "pdf" | "xlsx"): Promise<PdfResult> {
	const actor = await requireHrAccess();
	if (!actor) return { success: false, message: "Not authorized to export reports." };
	try {
		const compiled = await compileTechnicianReport(input, actor.name);
		if (!compiled.ok) return { success: false, message: compiled.message };
		const { report } = compiled;
		if (format === "pdf" && report.kind === "detail" && report.jobs.length > MAX_PDF_JOB_ROWS) {
			return { success: false, message: "This report has too many jobs for a PDF. Download the Excel file, or choose a shorter period." };
		}
		const file = await reportToFile(report, format);
		return { success: true, fileName: file.fileName, base64: file.base64, mime: format === "xlsx" ? XLSX : undefined };
	} catch (error) {
		console.error("Technician report export failed:", error);
		return { success: false, message: format === "xlsx" ? "Failed to generate the Excel file. Please try again." : "Failed to generate the PDF. Please try again." };
	}
}

/** The technician report as a PDF. `input` = { technicianId, mode, date | month | from + to | year } (validated here). */
export async function exportTechnicianReportPdf(input: unknown): Promise<PdfResult> {
	return exportReport(input, "pdf");
}

/** The technician report as an Excel workbook. */
export async function exportTechnicianReportXlsx(input: unknown): Promise<PdfResult> {
	return exportReport(input, "xlsx");
}
