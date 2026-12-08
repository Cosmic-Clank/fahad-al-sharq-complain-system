// One shared "rows + columns -> Excel / PDF table" helper for list downloads.
//
// A page describes its list as an `ExportTable` (title, filter summary, columns, rows of plain
// values); `tableToXlsxBase64` / `tableToPdfBase64` turn it into a file. Server-only (exceljs, pdf-lib).
//
//  - Excel keeps every value as is (Arabic included); money columns are real numbers formatted 0.00.
//  - PDF uses Helvetica, which cannot draw Arabic: every run of characters it can't draw is shown
//    as a single "?" and the PDF says so in its footer note. Excel has the full text.
import ExcelJS from "exceljs";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { Buffer } from "node:buffer";
import { toWinAnsi } from "./pdf-text";
import { formatDubaiDateTime } from "./dubai-time";
import { dubaiTodayYmd } from "./request-date-range";
import { workbookToBase64, XLSX_MIME } from "./xlsx-reports";

export { XLSX_MIME };

export type ExportCell = string | number | null;

export interface ExportColumn {
	header: string;
	/** Relative width in the PDF (and Excel): 1 = a narrow column such as a date; default 1 */
	weight?: number;
	/** Right-align (quantities, money) */
	align?: "left" | "right";
	/** Number shown with 2 decimals and thousands separators (a real number in Excel) */
	money?: boolean;
}

/** A second (third, …) table under the main one: its own heading, columns and rows. Excel: its own worksheet. */
export interface ExportSection {
	heading: string;
	columns: ExportColumn[];
	rows: ExportCell[][];
	/** Shown instead of the table when there are no rows */
	emptyText?: string;
}

export interface ExportTable {
	title: string;
	/** File name without date and extension, e.g. "inventory-items" */
	fileBase: string;
	/** "Label: value" lines describing the filters in force (first line of the sheet / PDF) */
	filters: string[];
	columns: ExportColumn[];
	rows: ExportCell[][];
	/** Extra lines under the filters (totals) */
	summary?: string[];
	/** Wide tables print landscape */
	landscape?: boolean;
	/** More tables under the main one (e.g. a materials summary under a job list) */
	sections?: ExportSection[];
}

export const PDF_MIME = "application/pdf";
const COMPANY = "Fahad Al Sharq AC Systems LLC";

export function exportFileName(table: ExportTable, ext: "xlsx" | "pdf"): string {
	return `${table.fileBase}-${dubaiTodayYmd()}.${ext}`;
}

const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function cellText(cell: ExportCell, col: ExportColumn): string {
	if (cell === null || cell === undefined || cell === "") return "";
	if (typeof cell === "number") return col.money ? money(cell) : String(cell);
	return cell;
}

function generatedLine(now: Date): string {
	return `Generated: ${formatDubaiDateTime(now)} (Dubai time)`;
}

// ───────────────────────────── Excel ─────────────────────────────

/** Header row at `headerRow`, then the rows; widths, frozen header and (optionally) autofilter. */
function writeGrid(ws: ExcelJS.Worksheet, headerRow: number, columns: ExportColumn[], rows: ExportCell[][], filter: boolean) {
	columns.forEach((c, i) => {
		const cell = ws.getCell(headerRow, i + 1);
		cell.value = c.header;
		cell.font = { bold: true, size: 10 };
		cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3F4F6" } };
		cell.alignment = { horizontal: c.align === "right" ? "right" : "left", vertical: "middle", wrapText: true };
		cell.border = { bottom: { style: "thin", color: { argb: "FF9CA3AF" } } };
	});
	rows.forEach((row, ri) => {
		columns.forEach((c, i) => {
			const v = row[i] ?? null;
			const cell = ws.getCell(headerRow + 1 + ri, i + 1);
			cell.value = v === "" ? null : v;
			if (c.money && typeof v === "number") cell.numFmt = "#,##0.00";
			cell.alignment = { horizontal: c.align === "right" ? "right" : "left", vertical: "top", wrapText: true };
		});
	});
	columns.forEach((c, i) => {
		ws.getColumn(i + 1).width = Math.round(10 + (c.weight ?? 1) * 7);
	});
	ws.views = [{ state: "frozen", ySplit: headerRow }];
	if (filter && rows.length > 0) ws.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: headerRow + rows.length, column: columns.length } };
}

export async function tableToXlsxBase64(table: ExportTable, now: Date = new Date()): Promise<string> {
	const wb = new ExcelJS.Workbook();
	wb.creator = COMPANY;
	wb.created = now;
	const ws = wb.addWorksheet(table.title.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Export");

	let r = 1;
	ws.getCell(r, 1).value = `${COMPANY} — ${table.title}`;
	ws.getCell(r, 1).font = { bold: true, size: 13 };
	r++;
	for (const line of [...table.filters, ...(table.summary ?? []), generatedLine(now), `Rows: ${table.rows.length}`]) {
		ws.getCell(r, 1).value = line;
		ws.getCell(r, 1).font = { size: 9, color: { argb: "FF6B7280" } };
		r++;
	}
	r++; // blank line
	writeGrid(ws, r, table.columns, table.rows, true);

	// Extra tables go to their own worksheets (their columns differ from the main table's)
	const used = new Set([ws.name]);
	for (const section of table.sections ?? []) {
		let name = section.heading.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Section";
		for (let n = 2; used.has(name); n++) name = `${name.slice(0, 28)} ${n}`;
		used.add(name);
		const sw = wb.addWorksheet(name);
		sw.getCell(1, 1).value = `${COMPANY} — ${section.heading}`;
		sw.getCell(1, 1).font = { bold: true, size: 13 };
		sw.getCell(2, 1).value = `Rows: ${section.rows.length}`;
		sw.getCell(2, 1).font = { size: 9, color: { argb: "FF6B7280" } };
		writeGrid(sw, 4, section.columns, section.rows, section.rows.length > 0);
	}

	return workbookToBase64(wb);
}

// ───────────────────────────── PDF ─────────────────────────────

const ink = rgb(0.12, 0.14, 0.18);
const subt = rgb(0.45, 0.48, 0.53);
const lineColor = rgb(0.85, 0.87, 0.9);
const band = rgb(0.95, 0.96, 0.98);

const A4 = { w: 595.28, h: 841.89 };
const MARGIN = 28;
const FONT_SIZE = 7.5;
const LEAD = 9.5;
const PAD = 3;
/** A cell taller than this many lines is cut with "..." (the Excel file has the whole text) */
const MAX_CELL_LINES = 4;

/** Splits text into lines no wider than `width`; words longer than a line are broken. */
function wrapText(text: string, font: PDFFont, size: number, width: number): string[] {
	const lines: string[] = [];
	for (const paragraph of text.split("\n")) {
		let current = "";
		for (const word of paragraph.split(/\s+/).filter(Boolean)) {
			let w = word;
			const next = current ? `${current} ${w}` : w;
			if (font.widthOfTextAtSize(next, size) <= width) {
				current = next;
				continue;
			}
			if (current) lines.push(current);
			current = "";
			while (font.widthOfTextAtSize(w, size) > width && w.length > 1) {
				let n = w.length - 1;
				while (n > 1 && font.widthOfTextAtSize(w.slice(0, n), size) > width) n--;
				lines.push(w.slice(0, n));
				w = w.slice(n);
			}
			current = w;
		}
		lines.push(current);
	}
	return lines;
}

function clampLines(lines: string[], font: PDFFont, size: number, width: number): string[] {
	if (lines.length <= MAX_CELL_LINES) return lines;
	const kept = lines.slice(0, MAX_CELL_LINES);
	let last = kept[MAX_CELL_LINES - 1];
	while (last.length > 1 && font.widthOfTextAtSize(`${last}...`, size) > width) last = last.slice(0, -1);
	kept[MAX_CELL_LINES - 1] = `${last}...`;
	return kept;
}

export async function tableToPdfBase64(table: ExportTable, now: Date = new Date()): Promise<string> {
	const doc = await PDFDocument.create();
	doc.setTitle(table.title);
	doc.setCreator(COMPANY);
	const font = await doc.embedFont(StandardFonts.Helvetica);
	const bold = await doc.embedFont(StandardFonts.HelveticaBold);

	const pageW = table.landscape ? A4.h : A4.w;
	const pageH = table.landscape ? A4.w : A4.h;
	const usable = pageW - MARGIN * 2;
	const bottom = MARGIN + 14;

	// Column widths from the weights
	const totalWeight = table.columns.reduce((s, c) => s + (c.weight ?? 1), 0);
	const colW = table.columns.map((c) => (usable * (c.weight ?? 1)) / totalWeight);

	// Text safe for Helvetica; remember whether anything could not be drawn
	let replaced = false;
	const safe = (raw: string): string => {
		// Tabs and line breaks are drawable (each run becomes one space), so they must not count as "replaced" text
		const s = raw.replace(/[\t\r\n]+/g, " ");
		const out = toWinAnsi(s);
		if (out === s) return out;
		replaced = true;
		// A run of undrawable characters (an Arabic word) becomes one "?", not one per letter
		let result = "";
		let prevWasReplaced = false;
		for (const ch of s) {
			const one = toWinAnsi(ch);
			const bad = one === "?" && ch !== "?";
			if (bad) {
				if (!prevWasReplaced) result += "?";
				prevWasReplaced = true;
			} else {
				result += one;
				prevWasReplaced = false;
			}
		}
		return result;
	};

	const pages: PDFPage[] = [];
	let page = doc.addPage([pageW, pageH]);
	pages.push(page);
	let y = pageH - MARGIN;

	const drawLine = (t: string, size: number, f: PDFFont, color = ink, x = MARGIN) => {
		page.drawText(t, { x, y, size, font: f, color });
	};

	// ── Header block (first page only) ──
	y -= 12;
	drawLine(safe(COMPANY), 9, bold, subt);
	y -= 17;
	drawLine(safe(table.title), 15, bold);
	y -= 14;
	for (const line of [...table.filters, ...(table.summary ?? []), generatedLine(now), `Rows: ${table.rows.length}`]) {
		for (const l of wrapText(safe(line), font, 8.5, usable)) {
			drawLine(l, 8.5, font, subt);
			y -= 11;
		}
	}
	y -= 4;

	// The table being drawn: a page break repeats its header row
	let cols = table.columns;
	let widths = colW;

	const drawHeaderRow = () => {
		const headerLines = cols.map((c, i) => clampLines(wrapText(safe(c.header), bold, FONT_SIZE, widths[i] - PAD * 2), bold, FONT_SIZE, widths[i] - PAD * 2));
		const h = Math.max(...headerLines.map((l) => l.length)) * LEAD + PAD * 2;
		page.drawRectangle({ x: MARGIN, y: y - h, width: usable, height: h, color: band });
		let x = MARGIN;
		headerLines.forEach((lines, i) => {
			lines.forEach((l, li) => {
				const w = bold.widthOfTextAtSize(l, FONT_SIZE);
				page.drawText(l, { x: cols[i].align === "right" ? x + widths[i] - PAD - w : x + PAD, y: y - PAD - FONT_SIZE - li * LEAD + 1, size: FONT_SIZE, font: bold, color: ink });
			});
			x += widths[i];
		});
		y -= h;
	};

	const newPage = () => {
		page = doc.addPage([pageW, pageH]);
		pages.push(page);
		y = pageH - MARGIN;
		drawHeaderRow();
	};

	const drawTable = (columns: ExportColumn[], rows: ExportCell[][], emptyText: string) => {
		cols = columns;
		const total = columns.reduce((s, c) => s + (c.weight ?? 1), 0);
		widths = columns.map((c) => (usable * (c.weight ?? 1)) / total);
		drawHeaderRow();

		if (rows.length === 0) {
			y -= 14;
			drawLine(emptyText, 9, font, subt, MARGIN + PAD);
		}

		for (const row of rows) {
			const cells = columns.map((c, i) => {
				const text = safe(cellText(row[i] ?? null, c));
				return clampLines(wrapText(text, font, FONT_SIZE, widths[i] - PAD * 2), font, FONT_SIZE, widths[i] - PAD * 2);
			});
			const h = Math.max(1, ...cells.map((l) => l.length)) * LEAD + PAD * 2;
			if (y - h < bottom) newPage();
			let x = MARGIN;
			cells.forEach((lines, i) => {
				lines.forEach((l, li) => {
					if (!l) return;
					const w = font.widthOfTextAtSize(l, FONT_SIZE);
					page.drawText(l, { x: columns[i].align === "right" ? x + widths[i] - PAD - w : x + PAD, y: y - PAD - FONT_SIZE - li * LEAD + 1, size: FONT_SIZE, font, color: ink });
				});
				x += widths[i];
			});
			y -= h;
			page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + usable, y }, thickness: 0.4, color: lineColor });
		}
	};

	drawTable(table.columns, table.rows, "No rows match these filters.");

	for (const section of table.sections ?? []) {
		// Heading + header row + one row must fit, else start a new page
		if (y - 60 < bottom) {
			page = doc.addPage([pageW, pageH]);
			pages.push(page);
			y = pageH - MARGIN;
		} else y -= 14;
		y -= 10;
		drawLine(safe(section.heading), 10.5, bold);
		y -= 6;
		drawTable(section.columns, section.rows, section.emptyText ?? "None.");
	}

	// ── Footer on every page: note (if text was replaced), title and "Page x of y" ──
	pages.forEach((p, i) => {
		p.drawText(safe(`${COMPANY} — ${table.title}`), { x: MARGIN, y: MARGIN - 4, size: 7, font, color: subt });
		const label = `Page ${i + 1} of ${pages.length}`;
		p.drawText(label, { x: pageW - MARGIN - font.widthOfTextAtSize(label, 7), y: MARGIN - 4, size: 7, font, color: subt });
		if (replaced) p.drawText("? = text this PDF cannot show (e.g. Arabic). The Excel download has the full text.", { x: MARGIN, y: MARGIN + 6, size: 7, font, color: subt });
	});

	return Buffer.from(await doc.save()).toString("base64");
}
