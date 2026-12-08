// Excel workbook builders for HR / inventory reports. Pure functions over
// plain data so they can be unit-tested in node without a session.
import ExcelJS from "exceljs";
import { daysInMonth, monthLabel } from "./hr-dates";
import { unitLabel , type UnitRef } from "./inventory-units";
import { summarizeRestockRows, type RestockSummary } from "./vat";
import { chargeTotals } from "./private-charge";
import type { SalarySummary } from "./hr-salary-summary";
import { LEAVE_SALARY_STATUS_LABELS, totalsOf, type LeaveSalaryRow } from "./hr-leave-salary";

const FILL = {
	present: { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9F2E1" } } as ExcelJS.Fill,
	leave: { type: "pattern", pattern: "solid", fgColor: { argb: "FFE0F2FE" } } as ExcelJS.Fill,
	late: { type: "pattern", pattern: "solid", fgColor: { argb: "FFFDEBC8" } } as ExcelJS.Fill,
	absent: { type: "pattern", pattern: "solid", fgColor: { argb: "FFF9D3D3" } } as ExcelJS.Fill,
	header: { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3F4F6" } } as ExcelJS.Fill,
};

export interface AttendanceXlsxEmployee {
	fullName: string;
	/** date ("YYYY-MM-DD") -> { status, earlyLeave } */
	/** earlyLeave = any early leave (marked *); otherLeave = reason OTHER (counts toward the 3× deduction) */
	records: Record<string, { status: string; earlyLeave: boolean; otherLeave: boolean }>;
	/** Approved leave: date → leave type. Shown as "V" when there is no attendance entry. */
	leave?: Record<string, string>;
}

export function buildAttendanceWorkbook(month: string, employees: AttendanceXlsxEmployee[]): ExcelJS.Workbook {
	const wb = new ExcelJS.Workbook();
	wb.creator = "Fahad Al Sharq AC Systems LLC";
	const ws = wb.addWorksheet(`Attendance ${month}`, { views: [{ state: "frozen", xSplit: 1, ySplit: 4 }] });

	const days = daysInMonth(month);
	const totalCols = 1 + days.length + 5;

	// Title + legend
	ws.mergeCells(1, 1, 1, totalCols);
	const title = ws.getCell(1, 1);
	title.value = `Fahad Al Sharq AC Systems LLC — Attendance Sheet — ${monthLabel(month)}`;
	title.font = { bold: true, size: 13 };
	ws.mergeCells(2, 1, 2, totalCols);
	const legend = ws.getCell(2, 1);
	legend.value = "P = Present, L = Late, A = Absent, V = On leave, * = early leave";
	legend.font = { size: 9, color: { argb: "FF6B7280" } };

	// Header row (row 4)
	const headerRow = ws.getRow(4);
	headerRow.getCell(1).value = "Employee";
	days.forEach((d, i) => {
		headerRow.getCell(2 + i).value = Number(d.slice(8));
	});
	const totalsStart = 2 + days.length;
	["Present", "Late", "Absent", "'Other' leaves", "On leave"].forEach((label, i) => {
		headerRow.getCell(totalsStart + i).value = label;
	});
	headerRow.eachCell((cell) => {
		cell.font = { bold: true, size: 9 };
		cell.fill = FILL.header;
		cell.alignment = { horizontal: "center" };
	});
	headerRow.getCell(1).alignment = { horizontal: "left" };

	// Data rows
	employees.forEach((emp, r) => {
		const row = ws.getRow(5 + r);
		row.getCell(1).value = emp.fullName;
		let present = 0;
		let late = 0;
		let absent = 0;
		let otherLeaves = 0;
		let onLeave = 0;
		days.forEach((d, i) => {
			const rec = emp.records[d];
			if (!rec) {
				if (emp.leave?.[d]) {
					const cell = row.getCell(2 + i);
					cell.value = "V";
					cell.alignment = { horizontal: "center" };
					cell.font = { size: 9, bold: true };
					cell.fill = FILL.leave;
					onLeave++;
				}
				return;
			}
			const cell = row.getCell(2 + i);
			const letter = rec.status === "PRESENT" ? "P" : rec.status === "LATE" ? "L" : "A";
			cell.value = rec.earlyLeave ? `${letter}*` : letter;
			cell.alignment = { horizontal: "center" };
			cell.font = { size: 9, bold: true };
			cell.fill = rec.status === "PRESENT" ? FILL.present : rec.status === "LATE" ? FILL.late : FILL.absent;
			if (rec.status === "PRESENT") present++;
			else if (rec.status === "LATE") late++;
			else absent++;
			if (rec.otherLeave) otherLeaves++;
		});
		row.getCell(totalsStart).value = present;
		row.getCell(totalsStart + 1).value = late;
		row.getCell(totalsStart + 2).value = absent;
		row.getCell(totalsStart + 3).value = otherLeaves;
		row.getCell(totalsStart + 4).value = onLeave;
		for (let i = 0; i < 5; i++) row.getCell(totalsStart + i).alignment = { horizontal: "center" };
	});

	// Column widths
	ws.getColumn(1).width = 26;
	for (let i = 0; i < days.length; i++) ws.getColumn(2 + i).width = 4;
	for (let i = 0; i < 5; i++) ws.getColumn(totalsStart + i).width = 12;

	return wb;
}

export interface UsageXlsxRow {
	buildingName: string;
	/** Which building the row is for ("b:<id>", "t:<text>", "stock", "none"); two buildings may share a name */
	buildingKey?: string;
	itemName: string;
	itemCode: string | null;
	category: string | null;
	unit: UnitRef;
	totalQuantity: number;
	timesUsed: number;
	estimatedCost: number | null; // null when no unit price is set
}

export function buildUsageWorkbook(rows: UsageXlsxRow[], rangeLabel: string): ExcelJS.Workbook {
	const wb = new ExcelJS.Workbook();
	wb.creator = "Fahad Al Sharq AC Systems LLC";
	const ws = wb.addWorksheet("Usage by Building", { views: [{ state: "frozen", ySplit: 4 }] });

	ws.mergeCells("A1:G1");
	ws.getCell("A1").value = `Fahad Al Sharq AC Systems LLC — Inventory Usage by Building`;
	ws.getCell("A1").font = { bold: true, size: 13 };
	ws.mergeCells("A2:G2");
	ws.getCell("A2").value = rangeLabel;
	ws.getCell("A2").font = { size: 9, color: { argb: "FF6B7280" } };

	const header = ws.getRow(4);
	["Building", "Item", "Code", "Category", "Quantity Used", "Times Used", "Est. Cost (AED)"].forEach((label, i) => {
		const cell = header.getCell(1 + i);
		cell.value = label;
		cell.font = { bold: true, size: 10 };
		cell.fill = FILL.header;
	});

	let r = 5;
	let lastBuilding: string | null = null;
	let grandCost = 0;
	for (const row of rows) {
		const wsRow = ws.getRow(r++);
		// Show the building name only on its first row, like a grouped report
		wsRow.getCell(1).value = row.buildingName === lastBuilding ? "" : row.buildingName;
		if (row.buildingName !== lastBuilding) wsRow.getCell(1).font = { bold: true };
		lastBuilding = row.buildingName;
		wsRow.getCell(2).value = row.itemName;
		wsRow.getCell(3).value = row.itemCode ?? "";
		wsRow.getCell(4).value = row.category ?? "";
		wsRow.getCell(5).value = `${Number(row.totalQuantity.toFixed(2))} ${unitLabel(row.unit)}`;
		wsRow.getCell(6).value = row.timesUsed;
		if (row.estimatedCost !== null) {
			wsRow.getCell(7).value = Number(row.estimatedCost.toFixed(2));
			grandCost += row.estimatedCost;
		}
	}

	const totalRow = ws.getRow(r + 1);
	totalRow.getCell(4).value = "Total estimated cost:";
	totalRow.getCell(4).font = { bold: true };
	totalRow.getCell(7).value = Number(grandCost.toFixed(2));
	totalRow.getCell(7).font = { bold: true };

	ws.getColumn(1).width = 28;
	ws.getColumn(2).width = 30;
	ws.getColumn(3).width = 14;
	ws.getColumn(4).width = 16;
	ws.getColumn(5).width = 16;
	ws.getColumn(6).width = 12;
	ws.getColumn(7).width = 16;

	return wb;
}

export function buildSalarySummaryWorkbook(summary: SalarySummary): ExcelJS.Workbook {
	const wb = new ExcelJS.Workbook();
	wb.creator = "Fahad Al Sharq AC Systems LLC";
	const ws = wb.addWorksheet(`Salaries ${summary.month}`, { views: [{ state: "frozen", xSplit: 1, ySplit: 4 }] });

	const headers = ["Employee", "Basic", "Housing allowance", "Transportation allowance", "Phone allowance", "Other & general allowances", "Bonuses", "Incentives", "Overtime", "Gross", "Deductions", "Net Pay", "Present", "Late", "Absent", "Leave salary paid"];
	const money = "#,##0.00";

	ws.mergeCells(1, 1, 1, headers.length);
	ws.getCell(1, 1).value = `Fahad Al Sharq AC Systems LLC — Monthly Salary Summary — ${monthLabel(summary.month)}`;
	ws.getCell(1, 1).font = { bold: true, size: 13 };
	ws.mergeCells(2, 1, 2, headers.length);
	ws.getCell(2, 1).value = "Amounts in AED. Net = basic + allowances (housing, transportation, phone, other & general) + bonuses + incentives + overtime − salary deductions. Other & general = itemised 'Other' allowances plus the older general (not itemised) allowance. Gross = Basic + Housing + Transportation + Phone + Other & general + Bonuses + Incentives + Overtime (there is no separate total-allowances column, so the row adds up exactly). Attendance = days recorded this month. Leave salary paid = leave salary paid with a payment date in this month (not part of Net Pay).";
	ws.getCell(2, 1).font = { size: 9, color: { argb: "FF6B7280" } };

	const header = ws.getRow(4);
	headers.forEach((label, i) => {
		const cell = header.getCell(1 + i);
		cell.value = label;
		cell.font = { bold: true, size: 10 };
		cell.fill = FILL.header;
		cell.alignment = { horizontal: i === 0 ? "left" : "center" };
	});

	const writeRow = (r: number, name: string, v: SalarySummary["totals"]) => {
		const row = ws.getRow(r);
		row.getCell(1).value = name;
		[v.basic, v.housing, v.transportation, v.phone, v.otherAllowances, v.bonuses, v.incentives, v.overtime, v.gross, v.deductions, v.net].forEach((n, i) => {
			row.getCell(2 + i).value = n;
			row.getCell(2 + i).numFmt = money;
		});
		[v.present, v.late, v.absent].forEach((n, i) => {
			row.getCell(13 + i).value = n;
			row.getCell(13 + i).alignment = { horizontal: "center" };
		});
		row.getCell(16).value = v.leaveSalaryPaid;
		row.getCell(16).numFmt = money;
		return row;
	};

	summary.rows.forEach((row, i) => {
		const wsRow = writeRow(5 + i, row.hasProfile ? row.fullName : `${row.fullName} (no HR profile)`, row);
		wsRow.getCell(12).font = { bold: true };
	});
	const totalRow = writeRow(5 + summary.rows.length, "TOTAL", summary.totals);
	totalRow.eachCell((cell) => {
		cell.font = { bold: true };
		cell.fill = FILL.header;
	});

	ws.getColumn(1).width = 30;
	for (let i = 2; i <= 12; i++) ws.getColumn(i).width = 14;
	for (let i = 13; i <= 15; i++) ws.getColumn(i).width = 9;
	ws.getColumn(16).width = 17;
	header.height = 32;
	for (let i = 1; i <= headers.length; i++) header.getCell(i).alignment = { horizontal: i === 1 ? "left" : "center", vertical: "middle", wrapText: true };

	return wb;
}

// ─────────────────────── Restock costs ───────────────────────

export interface RestockCostXlsxRow {
	/** "YYYY-MM-DD HH:mm", Dubai time */
	date: string;
	itemName: string;
	itemCode: string | null;
	quantity: number;
	unit: UnitRef;
	/** The VAT-INCLUSIVE total; null for restocks recorded before costs were required */
	cost: number | null;
	/** VAT breakdown: null on restocks recorded before VAT was added (they only have the total) */
	vatRate: number | null;
	vatAmount: number | null;
	/** cost − VAT; null when there is no breakdown */
	net: number | null;
	recordedBy: string | null;
	notes: string | null;
	hasBill: boolean;
	/** Supplier typed on the restock, or the supplier of the purchase order it came in on */
	supplierName: string | null;
	/** cost / quantity (VAT included) */
	unitPrice: number | null;
	/** "RETURN" = goods sent back to the supplier: quantity, cost, net and VAT are negative, so the totals are net of returns. Missing = a restock. */
	kind?: "RESTOCK" | "RETURN";
	/** "PRT-00012" on a RETURN row */
	returnNumber?: string;
}

/** Figures for the whole period when `rows` is only the newest part of it (the export is capped): the totals come from the database. */
export interface RestockWorkbookTotals {
	summary: RestockSummary;
	returns: { count: number; total: number };
	/** Rows matching the period (restocks + returns) */
	rowsTotal: number;
}

export function buildRestockCostWorkbook(rows: RestockCostXlsxRow[], rangeLabel: string, totals?: RestockWorkbookTotals): ExcelJS.Workbook {
	const wb = new ExcelJS.Workbook();
	wb.creator = "Fahad Al Sharq AC Systems LLC";
	const ws = wb.addWorksheet("Restock Costs", { views: [{ state: "frozen", ySplit: 4 }] });

	ws.mergeCells("A1:I1");
	ws.getCell("A1").value = "Fahad Al Sharq AC Systems LLC — Restock Costs (material purchases)";
	ws.getCell("A1").font = { bold: true, size: 13 };
	ws.mergeCells("A2:I2");
	ws.getCell("A2").value = rangeLabel;
	ws.getCell("A2").font = { size: 9, color: { argb: "FF6B7280" } };

	const header = ws.getRow(4);
	["Date", "Item", "Code", "Quantity", "Unit", "Net (AED)", "VAT %", "VAT (AED)", "Total incl. VAT (AED)", "Recorded By", "Bill", "Notes", "Supplier", "Unit price incl. VAT (AED)", "Type"].forEach((label, i) => {
		const cell = header.getCell(1 + i);
		cell.value = label;
		cell.font = { bold: true, size: 10 };
		cell.fill = FILL.header;
	});

	const money = (cell: ExcelJS.Cell, value: number) => {
		cell.value = value;
		cell.numFmt = "#,##0.00";
	};

	let r = 5;
	for (const row of rows) {
		const wsRow = ws.getRow(r++);
		wsRow.getCell(1).value = row.date;
		wsRow.getCell(2).value = row.itemName;
		wsRow.getCell(3).value = row.itemCode ?? "";
		wsRow.getCell(4).value = Number(row.quantity.toFixed(3));
		wsRow.getCell(5).value = unitLabel(row.unit);
		if (row.cost !== null) {
			if (row.net !== null && row.vatAmount !== null && row.vatRate !== null) {
				money(wsRow.getCell(6), row.net);
				wsRow.getCell(7).value = row.vatRate / 100;
				wsRow.getCell(7).numFmt = "0%";
				money(wsRow.getCell(8), row.vatAmount);
			} else {
				// recorded before VAT was added: only the VAT-inclusive total is known, nothing is estimated
				wsRow.getCell(6).value = "no VAT breakdown";
				wsRow.getCell(6).font = { italic: true, color: { argb: "FF6B7280" } };
			}
			money(wsRow.getCell(9), row.cost);
		} else {
			wsRow.getCell(9).value = "not recorded";
		}
		wsRow.getCell(10).value = row.recordedBy ?? "";
		wsRow.getCell(11).value = row.hasBill ? "Yes" : "No";
		wsRow.getCell(12).value = row.notes ?? "";
		wsRow.getCell(13).value = row.supplierName ?? "";
		if (row.unitPrice !== null) money(wsRow.getCell(14), row.unitPrice);
		if (row.kind === "RETURN") {
			wsRow.getCell(15).value = row.returnNumber ? `Return to supplier ${row.returnNumber}` : "Return to supplier";
			for (let c = 1; c <= 15; c++) wsRow.getCell(c).font = { color: { argb: "FFC2410C" } };
		} else wsRow.getCell(15).value = "Restock";
	}

	// Totals of the filtered period (exact, in fils). Net and VAT only add up the rows that have a breakdown.
	// They cover ALL rows of the period (from the database when the list is capped), not just the rows above.
	const returnRows = rows.filter((x) => x.kind === "RETURN");
	const t = totals?.summary ?? summarizeRestockRows(rows);
	const returned = totals?.returns ?? { count: returnRows.length, total: -summarizeRestockRows(returnRows).total };
	const totalRow = ws.getRow(r + 1);
	totalRow.getCell(5).value = returned.count > 0 ? "Total (net of returns):" : "Total:";
	totalRow.getCell(5).font = { bold: true };
	if (t.vat.rows > 0) {
		money(totalRow.getCell(6), t.vat.net);
		money(totalRow.getCell(8), t.vat.vat);
	}
	money(totalRow.getCell(9), t.total);
	for (const c of [6, 8, 9]) totalRow.getCell(c).font = { bold: true };

	let noteAt = r + 2;
	const addNote = (text: string) => {
		const note = ws.getRow(noteAt++);
		note.getCell(5).value = text;
		note.getCell(5).font = { italic: true, size: 9, color: { argb: "FF6B7280" } };
	};
	if (totals && totals.rowsTotal > rows.length) {
		addNote(`Only the newest ${rows.length} of ${totals.rowsTotal} rows are listed above. The totals cover all ${totals.rowsTotal} rows of this period. Narrow the dates to list the others.`);
	}
	if (t.withoutVat.count > 0) {
		addNote(`Net and VAT cover ${t.vat.rows} row(s) with a VAT breakdown (total ${t.vat.total.toFixed(2)} AED). ${t.withoutVat.count} older restock(s), ${t.withoutVat.total.toFixed(2)} AED, were recorded before VAT was added: only their VAT-inclusive total is known, so they are in the Total only.`);
	}
	if (t.returnsWithoutVat.count > 0) {
		addNote(`${t.returnsWithoutVat.count} purchase return(s) of such older deliveries (${t.returnsWithoutVat.total.toFixed(2)} AED) have no VAT breakdown either: they are deducted from the Total only.`);
	}
	if (returned.count > 0) {
		addNote(`Includes ${returned.count} purchase return(s) (goods sent back to the supplier), shown as negative rows: ${returned.total.toFixed(2)} AED incl. VAT deducted from the purchases.`);
	}

	[18, 30, 14, 10, 7, 14, 8, 12, 16, 18, 7, 40, 24, 16, 24].forEach((w, i) => (ws.getColumn(i + 1).width = w));
	return wb;
}

// ─────────────────────── Private job earnings ───────────────────────

export interface EarningsXlsxRow {
	complaintId: number;
	/** "YYYY-MM-DD", Dubai: completion day, or the day it was filed when not completed */
	jobDate: string;
	status: string;
	customerName: string;
	buildingName: string;
	apartmentNumber: string;
	/** VAT-inclusive total charged; null = no amount entered yet */
	total: number | null;
	/** Labour / work value (total - VAT); null when the amount has no VAT breakdown (recorded before VAT was added) */
	labour: number | null;
	vatRate: number | null;
	vat: number | null;
}

export function buildEarningsWorkbook(rows: EarningsXlsxRow[], title: string): ExcelJS.Workbook {
	const wb = new ExcelJS.Workbook();
	wb.creator = "Fahad Al Sharq AC Systems LLC";
	const ws = wb.addWorksheet("Private Job Earnings", { views: [{ state: "frozen", ySplit: 4 }] });
	const LAST = 10; // column J
	const MONEY = "#,##0.00";

	ws.mergeCells(1, 1, 1, LAST);
	ws.getCell("A1").value = "Fahad Al Sharq AC Systems LLC — Private Job Earnings";
	ws.getCell("A1").font = { bold: true, size: 13 };
	ws.mergeCells(2, 1, 2, LAST);
	ws.getCell("A2").value = title;
	ws.getCell("A2").font = { size: 9, color: { argb: "FF6B7280" } };

	const header = ws.getRow(4);
	["Complaint #", "Job Date", "Status", "Customer", "Building", "Apartment", "Labour (AED)", "VAT rate", "VAT (AED)", "Total (AED)"].forEach((label, i) => {
		const cell = header.getCell(1 + i);
		cell.value = label;
		cell.font = { bold: true, size: 10 };
		cell.fill = FILL.header;
	});

	let r = 5;
	for (const row of rows) {
		const wsRow = ws.getRow(r++);
		wsRow.getCell(1).value = row.complaintId;
		wsRow.getCell(2).value = row.jobDate;
		wsRow.getCell(3).value = row.status;
		wsRow.getCell(4).value = row.customerName;
		wsRow.getCell(5).value = row.buildingName;
		wsRow.getCell(6).value = row.apartmentNumber;
		if (row.total === null) {
			wsRow.getCell(10).value = "not entered";
			continue;
		}
		if (row.labour !== null && row.vat !== null && row.vatRate !== null) {
			wsRow.getCell(7).value = row.labour;
			wsRow.getCell(8).value = row.vatRate / 100;
			wsRow.getCell(9).value = row.vat;
			wsRow.getCell(7).numFmt = MONEY;
			wsRow.getCell(8).numFmt = "0%";
			wsRow.getCell(9).numFmt = MONEY;
		} else {
			// recorded before VAT was added: only the total is known
			for (const c of [7, 8, 9]) wsRow.getCell(c).value = "—";
		}
		wsRow.getCell(10).value = row.total;
		wsRow.getCell(10).numFmt = MONEY;
	}

	// Totals, exact in whole fils (lib/private-charge.ts). Amounts without a VAT breakdown are counted in the Total only.
	const t = chargeTotals(rows);
	const totalLine = (label: string, labour: number | null, vat: number | null, total: number, bold = true) => {
		const line = ws.getRow(r++);
		ws.mergeCells(line.number, 1, line.number, 6);
		line.getCell(1).value = label;
		line.getCell(1).alignment = { horizontal: "right" };
		line.getCell(1).font = { bold };
		if (labour !== null) line.getCell(7).value = labour;
		if (vat !== null) line.getCell(9).value = vat;
		line.getCell(10).value = total;
		for (const c of [7, 9, 10]) {
			line.getCell(c).numFmt = MONEY;
			line.getCell(c).font = { bold };
		}
	};
	r += 1;
	if (t.withoutVat.jobs === 0) {
		totalLine("Total earned:", t.withVat.labour, t.withVat.vat, t.total);
	} else {
		totalLine(`Jobs with a VAT breakdown (${t.withVat.jobs}):`, t.withVat.labour, t.withVat.vat, t.withVat.total, false);
		totalLine(`Jobs without a VAT breakdown (${t.withoutVat.jobs}):`, null, null, t.withoutVat.total, false);
		totalLine("Total earned (incl. VAT):", null, null, t.total);
		r += 1;
		ws.mergeCells(r, 1, r, LAST);
		ws.getCell(r, 1).value = "Jobs without a VAT breakdown were recorded before VAT was added to this report: only their total is known (shown as —), so they are in the Total only, never in Labour or VAT.";
		ws.getCell(r, 1).font = { size: 9, italic: true, color: { argb: "FF6B7280" } };
	}

	[12, 12, 12, 26, 26, 12, 15, 9, 12, 15].forEach((w, i) => (ws.getColumn(i + 1).width = w));
	return wb;
}

export async function workbookToBase64(wb: ExcelJS.Workbook): Promise<string> {
	const buffer = await wb.xlsx.writeBuffer();
	return Buffer.from(buffer).toString("base64");
}

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// ─────────────────────── Leave salary ───────────────────────

/** One sheet of leave-salary records (all employees or one), with a totals row. `filterLabel` says what was filtered. */
export function buildLeaveSalaryWorkbook(rows: LeaveSalaryRow[], filterLabel: string): ExcelJS.Workbook {
	const wb = new ExcelJS.Workbook();
	wb.creator = "Fahad Al Sharq AC Systems LLC";
	const ws = wb.addWorksheet("Leave salary", { views: [{ state: "frozen", xSplit: 2, ySplit: 4 }] });
	const money = "#,##0.00";
	const headers = ["Employee", "Year", "Leave days", "Basic salary", "Daily rate", "Leave salary", "Arrears days", "Arrears amount", "Total due", "Paid", "Unpaid", "Last payment date", "Status", "Notes", "Payments (amount on date)"];

	ws.mergeCells(1, 1, 1, headers.length);
	ws.getCell(1, 1).value = "Fahad Al Sharq AC Systems LLC — Leave Salary";
	ws.getCell(1, 1).font = { bold: true, size: 13 };
	ws.mergeCells(2, 1, 2, headers.length);
	ws.getCell(2, 1).value = `${filterLabel}. Amounts in AED. Leave salary = basic / 30 x days (editable); total due = leave salary + arrears; unpaid = total due - paid.`;
	ws.getCell(2, 1).font = { size: 9, color: { argb: "FF6B7280" } };

	const header = ws.getRow(4);
	headers.forEach((label, i) => {
		const cell = header.getCell(1 + i);
		cell.value = label;
		cell.font = { bold: true, size: 10 };
		cell.fill = FILL.header;
		cell.alignment = { horizontal: i === 0 || i === 13 || i === 14 ? "left" : "center" };
	});

	rows.forEach((r, i) => {
		const row = ws.getRow(5 + i);
		row.getCell(1).value = r.fullName;
		row.getCell(2).value = r.entitlementYear;
		row.getCell(3).value = r.leaveDays;
		[r.basicSalary, r.dailyRate, r.amount].forEach((n, k) => {
			row.getCell(4 + k).value = n;
			row.getCell(4 + k).numFmt = money;
		});
		row.getCell(7).value = r.arrearsDays;
		[r.arrearsAmount, r.due, r.paidAmount, r.outstanding].forEach((n, k) => {
			row.getCell(8 + k).value = n;
			row.getCell(8 + k).numFmt = money;
		});
		row.getCell(12).value = r.paymentDate ?? "";
		row.getCell(13).value = LEAVE_SALARY_STATUS_LABELS[r.status];
		row.getCell(14).value = r.notes ?? "";
		// Every payment with its own date (the "last payment date" column is only the latest of them)
		row.getCell(15).value = r.instalments.map((i) => `${i.amount.toFixed(2)} on ${i.paidOn}`).join("; ");
		row.getCell(11).font = { bold: true };
		row.getCell(2).alignment = { horizontal: "center" };
	});

	const t = totalsOf(rows);
	const total = ws.getRow(5 + rows.length);
	total.getCell(1).value = `TOTAL (${rows.length} record${rows.length === 1 ? "" : "s"})`;
	total.getCell(3).value = t.days;
	total.getCell(6).value = t.amount;
	total.getCell(7).value = t.arrearsDays;
	[t.arrearsAmount, t.due, t.paid, t.outstanding].forEach((n, k) => (total.getCell(8 + k).value = n));
	[6, 8, 9, 10, 11].forEach((c) => (total.getCell(c).numFmt = money));
	total.eachCell({ includeEmpty: true }, (cell) => {
		cell.font = { bold: true };
		cell.fill = FILL.header;
	});

	ws.getColumn(1).width = 30;
	ws.getColumn(2).width = 8;
	[3, 7].forEach((c) => (ws.getColumn(c).width = 11));
	[4, 5, 6, 8, 9, 10, 11].forEach((c) => (ws.getColumn(c).width = 14));
	ws.getColumn(12).width = 14;
	ws.getColumn(13).width = 18;
	ws.getColumn(14).width = 36;
	ws.getColumn(15).width = 44;

	return wb;
}
