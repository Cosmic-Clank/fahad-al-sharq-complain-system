"use server";

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { Buffer } from "node:buffer";
import prismaClient from "@/lib/prisma";
import { requireRole } from "@/lib/authz";
import { pdfQty, toWinAnsi } from "@/lib/pdf-text";
import { round2 } from "@/lib/hr-payroll";
import { todayYmdDubai } from "@/lib/hr-dates";
import { CUSTOM_UNIT_SELECT } from "@/lib/inventory-units";
import { PO_MESSAGES, PO_STATUS_LABELS, poNumber } from "@/lib/purchase-orders";
import type { PdfResult } from "@/app/(auth)/dashboard/admin/hr/hrReportActions";

const A4W = 595.28;
const A4H = 841.89;
const M = 40;

const ink = rgb(0.12, 0.14, 0.18);
const subt = rgb(0.45, 0.48, 0.53);
const line = rgb(0.85, 0.87, 0.9);
const band = rgb(0.95, 0.96, 0.98);

const aed = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Cuts text to fit a width, adding "..." when it had to be shortened. */
function fit(text: string, font: PDFFont, size: number, width: number): string {
	const safe = toWinAnsi(text);
	if (font.widthOfTextAtSize(safe, size) <= width) return safe;
	let out = safe;
	while (out.length > 1 && font.widthOfTextAtSize(`${out}...`, size) > width) out = out.slice(0, -1);
	return `${out}...`;
}

/** Splits text into lines no wider than `width`. */
function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
	const words = toWinAnsi(text).split(/\s+/).filter(Boolean);
	const lines: string[] = [];
	let current = "";
	for (const w of words) {
		const next = current ? `${current} ${w}` : w;
		if (font.widthOfTextAtSize(next, size) <= width) current = next;
		else {
			if (current) lines.push(current);
			current = fit(w, font, size, width);
		}
	}
	if (current) lines.push(current);
	return lines;
}

/** The purchase order as a one-or-more page A4 document, to send to the supplier. */
export async function exportPurchaseOrderPdf(id: number): Promise<PdfResult> {
	const actor = await requireRole(["ADMIN", "INVENTORY_MANAGER"]);
	if (!actor) return { success: false, message: PO_MESSAGES.notAuthorized };
	if (!Number.isInteger(id) || id <= 0) return { success: false, message: PO_MESSAGES.notFound };

	const po = await prismaClient.purchaseOrder.findUnique({ where: { id }, include: { supplier: true, items: { orderBy: { id: "asc" }, include: { customUnit: { select: CUSTOM_UNIT_SELECT } } } } });
	if (!po) return { success: false, message: PO_MESSAGES.notFound };

	const number = poNumber(po.id);
	const orderDate = todayYmdDubai(po.orderedAt ?? po.createdAt);

	const doc = await PDFDocument.create();
	doc.setTitle(`Purchase Order ${number}`);
	const font = await doc.embedFont(StandardFonts.Helvetica);
	const bold = await doc.embedFont(StandardFonts.HelveticaBold);

	let page: PDFPage = doc.addPage([A4W, A4H]);
	let y = A4H - M;
	const text = (t: string, x: number, size: number, opts?: { bold?: boolean; color?: ReturnType<typeof rgb> }) =>
		page.drawText(toWinAnsi(t), { x, y, size, font: opts?.bold ? bold : font, color: opts?.color ?? ink });
	const right = (t: string, xRight: number, size: number, opts?: { bold?: boolean; color?: ReturnType<typeof rgb> }) => {
		const f = opts?.bold ? bold : font;
		const s = toWinAnsi(t);
		page.drawText(s, { x: xRight - f.widthOfTextAtSize(s, size), y, size, font: f, color: opts?.color ?? ink });
	};

	// ── Header ──
	text("Fahad Al Sharq AC Systems LLC", M, 15, { bold: true });
	right("PURCHASE ORDER", A4W - M, 15, { bold: true });
	y -= 18;
	text("Dubai, United Arab Emirates", M, 9, { color: subt });
	right(number, A4W - M, 11, { bold: true, color: subt });
	y -= 14;
	right(`Date: ${orderDate}`, A4W - M, 9, { color: subt });
	y -= 12;
	if (po.expectedDate) right(`Delivery by: ${po.expectedDate}`, A4W - M, 9, { color: subt });
	if (po.status === "DRAFT" || po.status === "CANCELLED") {
		y -= 12;
		right(`Status: ${PO_STATUS_LABELS[po.status]}`, A4W - M, 9, { bold: true, color: rgb(0.78, 0.16, 0.16) });
	}
	y -= 10;
	page.drawLine({ start: { x: M, y }, end: { x: A4W - M, y }, thickness: 1, color: line });

	// ── Supplier ──
	y -= 20;
	text("SUPPLIER", M, 8, { bold: true, color: subt });
	y -= 14;
	text(po.supplier.name, M, 11, { bold: true });
	const supplierLines = [
		po.supplier.contactPerson ? `Attn: ${po.supplier.contactPerson}` : null,
		po.supplier.address,
		[po.supplier.phone ? `Tel: ${po.supplier.phone}` : null, po.supplier.email].filter(Boolean).join("  ·  ") || null,
		po.supplier.trn ? `TRN: ${po.supplier.trn}` : null,
	].filter((l): l is string => !!l);
	for (const l of supplierLines) {
		for (const w of wrap(l, font, 9, A4W - 2 * M)) {
			y -= 12;
			text(w, M, 9);
		}
	}

	// ── Items table ──
	const cols = { no: M + 6, item: M + 28, qty: A4W - M - 190, price: A4W - M - 95, amount: A4W - M - 6 };
	const itemWidth = cols.qty - 70 - cols.item;
	const tableHeader = () => {
		y -= 26;
		page.drawRectangle({ x: M, y: y - 6, width: A4W - 2 * M, height: 20, color: band, borderColor: line, borderWidth: 0.5 });
		text("#", cols.no, 8.5, { bold: true });
		text("Item", cols.item, 8.5, { bold: true });
		right("Quantity", cols.qty, 8.5, { bold: true });
		right("Unit price (AED)", cols.price, 8.5, { bold: true });
		right("Amount (AED)", cols.amount, 8.5, { bold: true });
		y -= 8;
	};
	tableHeader();

	let total = 0;
	let unpriced = false;
	po.items.forEach((item, i) => {
		const needed = 20 + (item.itemCode ? 10 : 0) + (item.quantityReturned > 0 ? 11 : 0);
		if (y - needed < M + 80) {
			page = doc.addPage([A4W, A4H]);
			y = A4H - M;
			text(`${number} (continued)`, M, 9, { color: subt });
			tableHeader();
		}
		y -= 16;
		const amount = item.unitPrice !== null ? round2(item.quantity * item.unitPrice) : null;
		if (amount === null) unpriced = true;
		else total += amount;
		text(String(i + 1), cols.no, 9);
		text(fit(item.itemName, font, 9, itemWidth), cols.item, 9);
		right(pdfQty(item.quantity, item), cols.qty, 9);
		right(item.unitPrice !== null ? aed(item.unitPrice) : "-", cols.price, 9);
		right(amount !== null ? aed(amount) : "-", cols.amount, 9);
		if (item.itemCode) {
			y -= 11;
			text(fit(`Code: ${item.itemCode}`, font, 7.5, itemWidth), cols.item, 7.5, { color: subt });
		}
		if (item.quantityReturned > 0) {
			// goods that were delivered and then sent back to the supplier (purchase returns)
			y -= 11;
			text(fit(`Returned to supplier: ${formatQty(item.quantityReturned, item.unit)} of ${formatQty(item.quantityReceived, item.unit)} received`, font, 7.5, itemWidth), cols.item, 7.5, { color: rgb(0.76, 0.25, 0.05) });
		}
		page.drawLine({ start: { x: M, y: y - 6 }, end: { x: A4W - M, y: y - 6 }, thickness: 0.5, color: line });
	});

	// ── Total ──
	y -= 24;
	right(unpriced ? "Total of priced items (AED)" : "Total (AED)", cols.price, 10, { bold: true });
	right(aed(round2(total)), cols.amount, 10, { bold: true });
	if (unpriced) {
		y -= 13;
		right("Items without a price: please quote.", cols.amount, 8, { color: subt });
	}

	// ── Notes ──
	if (po.notes) {
		const noteLines = wrap(po.notes, font, 9, A4W - 2 * M);
		if (y - 30 - noteLines.length * 12 < M + 60) {
			page = doc.addPage([A4W, A4H]);
			y = A4H - M;
		}
		y -= 26;
		text("NOTES", M, 8, { bold: true, color: subt });
		for (const l of noteLines) {
			y -= 12;
			text(l, M, 9);
		}
	}

	// ── Signature ──
	if (y - 70 < M) {
		page = doc.addPage([A4W, A4H]);
		y = A4H - M;
	}
	y -= 50;
	page.drawLine({ start: { x: M, y }, end: { x: M + 180, y }, thickness: 0.5, color: ink });
	y -= 12;
	text("Authorised signature", M, 8.5, { color: subt });
	y -= 11;
	text(`Prepared by ${po.orderedByName ?? po.createdByName}`, M, 8.5, { color: subt });

	const bytes = await doc.save();
	return { success: true, fileName: `${number}.pdf`, base64: Buffer.from(bytes).toString("base64") };
}
