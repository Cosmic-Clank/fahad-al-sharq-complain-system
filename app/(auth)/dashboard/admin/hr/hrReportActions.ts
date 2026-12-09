"use server";

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { HR_STAFF_ROLES } from "@/lib/hr-roles";
import { Buffer } from "node:buffer";
import prismaClient from "@/lib/prisma";
import { currentMonthDubai, daysInMonth, monthLabel, todayYmdDubai } from "@/lib/hr-dates";
import { allowanceName, PAY_KIND_LABELS } from "@/lib/hr-allowances";
import { computeLeaveSalary, computePayslip } from "@/lib/hr-payroll";
import { formatLeaveDate, LEAVE_STATUS_LABELS, LEAVE_TYPE_LABELS } from "@/lib/hr-leave";
import { buildAttendanceWorkbook, buildLeaveSalaryWorkbook, buildSalarySummaryWorkbook, workbookToBase64, XLSX_MIME } from "@/lib/xlsx-reports";
import { LEAVE_SALARY_STATUSES, LEAVE_SALARY_STATUS_LABELS, totalsOf, type LeaveSalaryRow } from "@/lib/hr-leave-salary";
import { getLeaveSalaryRows } from "@/lib/hr-leave-salary-server";
import { getSalarySummary } from "@/lib/hr-salary-summary";
import { getAllowanceItemsForMonth } from "@/lib/hr-allowances-server";
import { getApprovedLeaveDays } from "@/lib/hr-leave-server";
import { describePenalty, JOINT_LETTER_TYPE_LABELS } from "@/lib/joint-letters";
import { isValidSignature } from "@/lib/signature-server";
import { toWinAnsi } from "@/lib/pdf-text";
import { requireHrAccess } from "@/lib/authz";

export type PdfResult = { success: true; fileName: string; base64: string; mime?: string } | { success: false; message: string };

const A4W = 595.28;
const A4H = 841.89;
const M = 36;

const ink = rgb(0.12, 0.14, 0.18);
const subt = rgb(0.45, 0.48, 0.53);
const line = rgb(0.85, 0.87, 0.9);
const green = rgb(0.13, 0.55, 0.28);
const amber = rgb(0.75, 0.52, 0.05);
const red = rgb(0.78, 0.16, 0.16);


/** "YYYY-MM-DD HH:mm" in Dubai time (the server runs in UTC). */
function dubaiStamp(d: Date): string {
	return new Date(d.getTime() + 4 * 60 * 60 * 1000).toISOString().replace("T", " ").slice(0, 16);
}

function drawHeader(page: PDFPage, fontBold: PDFFont, font: PDFFont, title: string, subtitle: string, pageW: number) {
	page.drawText("Fahad Al Sharq AC Systems LLC", { x: M, y: page.getHeight() - M - 10, size: 14, font: fontBold, color: ink });
	page.drawText(toWinAnsi(title), { x: M, y: page.getHeight() - M - 32, size: 11, font: fontBold, color: subt });
	page.drawText(toWinAnsi(subtitle), { x: M, y: page.getHeight() - M - 47, size: 9, font, color: subt });
	page.drawLine({ start: { x: M, y: page.getHeight() - M - 56 }, end: { x: pageW - M, y: page.getHeight() - M - 56 }, thickness: 1, color: line });
}

function finish(doc: PDFDocument, fileName: string): Promise<PdfResult> {
	return doc.save().then((bytes) => ({ success: true as const, fileName, base64: Buffer.from(bytes).toString("base64") }));
}

// ─────────────────────────── 1. Attendance sheet ───────────────────────────

/** Excel version of the monthly attendance sheet. */
export async function exportAttendanceSheetXlsx(month: string): Promise<PdfResult> {
	const actor = await requireHrAccess();
	if (!actor) return { success: false, message: "Not authorized to export reports." };
	if (!/^\d{4}-\d{2}$/.test(month)) return { success: false, message: "Invalid month." };

	const [users, records] = await Promise.all([
		prismaClient.user.findMany({
			where: { role: { in: HR_STAFF_ROLES } },
			select: { id: true, fullName: true },
			orderBy: { fullName: "asc" },
		}),
		prismaClient.attendanceRecord.findMany({
			where: { date: { startsWith: month } },
			select: { userId: true, date: true, status: true, earlyLeaveReason: true },
		}),
	]);

	const byUser = new Map<number, Record<string, { status: string; earlyLeave: boolean; otherLeave: boolean }>>();
	for (const r of records) {
		if (!byUser.has(r.userId)) byUser.set(r.userId, {});
		byUser.get(r.userId)![r.date] = { status: r.status, earlyLeave: r.earlyLeaveReason !== null, otherLeave: r.earlyLeaveReason === "OTHER" };
	}

	const leaveByKey = await getApprovedLeaveDays(month);
	const leaveByUser = new Map<number, Record<string, string>>();
	for (const [key, type] of Object.entries(leaveByKey)) {
		const [uid, date] = key.split("|");
		if (!leaveByUser.has(Number(uid))) leaveByUser.set(Number(uid), {});
		leaveByUser.get(Number(uid))![date] = type;
	}

	const wb = buildAttendanceWorkbook(
		month,
		users.map((u) => ({ fullName: u.fullName, records: byUser.get(u.id) ?? {}, leave: leaveByUser.get(u.id) }))
	);

	return { success: true, fileName: `attendance-${month}.xlsx`, base64: await workbookToBase64(wb), mime: XLSX_MIME };
}

export async function exportAttendanceSheetPdf(month: string): Promise<PdfResult> {
	const admin = await requireHrAccess();
	if (!admin) return { success: false, message: "Only admins can export reports." };
	if (!/^\d{4}-\d{2}$/.test(month)) return { success: false, message: "Invalid month." };

	const [users, records] = await Promise.all([
		prismaClient.user.findMany({
			where: { role: { in: HR_STAFF_ROLES } },
			select: { id: true, fullName: true },
			orderBy: { fullName: "asc" },
		}),
		prismaClient.attendanceRecord.findMany({
			where: { date: { startsWith: month } },
			select: { userId: true, date: true, status: true, earlyLeaveReason: true },
		}),
	]);

	const byKey = new Map(records.map((r) => [`${r.userId}|${r.date}`, r]));
	const leaveByKey = await getApprovedLeaveDays(month);
	const days = daysInMonth(month);
	const leaveBlue = rgb(0.03, 0.45, 0.68);

	// Landscape A4
	const W = A4H;
	const H = A4W;
	const doc = await PDFDocument.create();
	const font = await doc.embedFont(StandardFonts.Helvetica);
	const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

	const nameColW = 110;
	const cellW = (W - 2 * M - nameColW) / days.length;
	const rowH = 16;
	const perPage = 24;

	const statusColor = (s: string) => (s === "PRESENT" ? green : s === "LATE" ? amber : red);
	const statusLetter = (s: string) => (s === "PRESENT" ? "P" : s === "LATE" ? "L" : "A");

	for (let start = 0; start < Math.max(users.length, 1); start += perPage) {
		const page = doc.addPage([W, H]);
		drawHeader(page, fontBold, font, `Attendance Sheet — ${monthLabel(month)}`, `Generated ${todayYmdDubai()} by ${admin.name} · P = Present, L = Late, A = Absent, V = On leave, * = early leave`, W);

		let y = H - M - 76;
		// Day header row
		days.forEach((d, i) => {
			page.drawText(String(Number(d.slice(8))), { x: M + nameColW + i * cellW + cellW / 2 - 3, y, size: 6, font: fontBold, color: subt });
		});
		y -= 6;

		for (const user of users.slice(start, start + perPage)) {
			y -= rowH;
			page.drawLine({ start: { x: M, y: y - 4 }, end: { x: W - M, y: y - 4 }, thickness: 0.5, color: line });
			const name = toWinAnsi(user.fullName).slice(0, 24);
			page.drawText(name, { x: M, y, size: 8, font, color: ink });
			days.forEach((d, i) => {
				const rec = byKey.get(`${user.id}|${d}`);
				const x = M + nameColW + i * cellW + cellW / 2 - 3;
				if (!rec) {
					if (leaveByKey[`${user.id}|${d}`]) page.drawText("V", { x, y, size: 8, font: fontBold, color: leaveBlue });
					return;
				}
				page.drawText(statusLetter(rec.status), { x, y, size: 8, font: fontBold, color: statusColor(rec.status) });
				if (rec.earlyLeaveReason) page.drawText("*", { x: x + 6, y: y + 2, size: 7, font, color: rgb(0.45, 0.2, 0.65) });
			});
		}
	}

	return finish(doc, `attendance-${month}.pdf`);
}

// ─────────────────────────── 2. Payslip ───────────────────────────

export async function exportPayslipPdf(userId: number, month: string): Promise<PdfResult> {
	const admin = await requireHrAccess();
	if (!admin) return { success: false, message: "Only admins can export reports." };
	if (!/^\d{4}-\d{2}$/.test(month)) return { success: false, message: "Invalid month." };

	const [user, profile, allowanceItems, bonuses, penalties] = await Promise.all([
		prismaClient.user.findUnique({ where: { id: userId }, select: { fullName: true, username: true } }),
		prismaClient.employeeProfile.findUnique({ where: { userId } }),
		getAllowanceItemsForMonth(userId, month),
		prismaClient.bonus.findMany({ where: { userId, month }, select: { amount: true, note: true, kind: true }, orderBy: { id: "asc" } }),
		prismaClient.penalty.findMany({ where: { userId, effectiveMonth: month }, select: { type: true, amount: true, details: true, isAutomatic: true } }),
	]);
	if (!user) return { success: false, message: "Employee not found." };

	const payslip = computePayslip({ basicSalary: profile?.basicSalary ?? 0, allowances: profile?.allowances ?? 0, allowanceItems, bonuses, penalties });

	const doc = await PDFDocument.create();
	const font = await doc.embedFont(StandardFonts.Helvetica);
	const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
	const page = doc.addPage([A4W, A4H]);

	drawHeader(page, fontBold, font, `Payslip — ${monthLabel(month)}`, `Employee: ${user.fullName} (@${user.username}) · Generated ${todayYmdDubai()}`, A4W);

	let y = A4H - M - 90;
	const amountX = A4W - M - 90;

	page.drawText("Description", { x: M, y, size: 10, font: fontBold, color: subt });
	page.drawText("Amount (AED)", { x: amountX, y, size: 10, font: fontBold, color: subt });
	y -= 8;
	page.drawLine({ start: { x: M, y }, end: { x: A4W - M, y }, thickness: 1, color: line });

	for (const l of payslip.lines) {
		y -= 20;
		page.drawText(toWinAnsi(l.label).slice(0, 80), { x: M, y, size: 10, font, color: l.kind === "deduction" ? red : ink });
		const text = `${l.kind === "deduction" ? "-" : ""}${l.amount.toFixed(2)}`;
		page.drawText(text, { x: amountX, y, size: 10, font, color: l.kind === "deduction" ? red : ink });
	}

	y -= 12;
	page.drawLine({ start: { x: M, y }, end: { x: A4W - M, y }, thickness: 1, color: line });
	y -= 20;
	page.drawText("Gross (basic + allowances + bonuses, incentives, overtime)", { x: M, y, size: 10, font: fontBold, color: ink });
	page.drawText(payslip.gross.toFixed(2), { x: amountX, y, size: 10, font: fontBold, color: ink });
	y -= 20;
	page.drawText("Total deductions", { x: M, y, size: 10, font: fontBold, color: red });
	page.drawText(`-${payslip.totalDeductions.toFixed(2)}`, { x: amountX, y, size: 10, font: fontBold, color: red });

	y -= 34;
	page.drawRectangle({ x: M, y: y - 8, width: A4W - 2 * M, height: 30, color: rgb(0.9, 0.97, 0.92), borderColor: green, borderWidth: 1 });
	page.drawText("NET PAY", { x: M + 10, y, size: 12, font: fontBold, color: green });
	page.drawText(`AED ${payslip.net.toFixed(2)}`, { x: amountX - 20, y, size: 12, font: fontBold, color: green });

	y -= 70;
	page.drawText("Employee signature: ____________________", { x: M, y, size: 9, font, color: subt });
	page.drawText("Accountant signature: ____________________", { x: A4W / 2 + 10, y, size: 9, font, color: subt });

	return finish(doc, `payslip-${user.username}-${month}.pdf`);
}

// ─────────────────────────── 2b. Monthly salary summary (all employees) ───────────────────────────

export async function exportSalarySummaryXlsx(month: string): Promise<PdfResult> {
	const actor = await requireHrAccess();
	if (!actor) return { success: false, message: "Not authorized to export reports." };
	if (!/^\d{4}-\d{2}$/.test(month)) return { success: false, message: "Invalid month." };

	const wb = buildSalarySummaryWorkbook(await getSalarySummary(month));
	return { success: true, fileName: `salary-summary-${month}.xlsx`, base64: await workbookToBase64(wb), mime: XLSX_MIME };
}

export async function exportSalarySummaryPdf(month: string): Promise<PdfResult> {
	const actor = await requireHrAccess();
	if (!actor) return { success: false, message: "Not authorized to export reports." };
	if (!/^\d{4}-\d{2}$/.test(month)) return { success: false, message: "Invalid month." };

	const summary = await getSalarySummary(month);

	// Landscape A4
	const W = A4H;
	const H = A4W;
	const doc = await PDFDocument.create();
	const font = await doc.embedFont(StandardFonts.Helvetica);
	const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

	// Column layout: name, money columns (allowance breakdown, then bonus / incentive / overtime), attendance, leave salary
	// (all right-aligned except the name). 8 pt so the whole breakdown fits one landscape page.
	const cols = [
		{ label: "Employee", w: 100 },
		{ label: "Basic", w: 48 },
		{ label: "Housing", w: 48 },
		{ label: "Transport", w: 48 },
		{ label: "Phone", w: 48 },
		{ label: "Other/gen.", w: 48 },
		{ label: "Bonuses", w: 48 },
		{ label: "Incentives", w: 48 },
		{ label: "Overtime", w: 48 },
		{ label: "Gross", w: 50 },
		{ label: "Deductions", w: 50 },
		{ label: "Net Pay", w: 50 },
		{ label: "Pres.", w: 28 },
		{ label: "Late", w: 24 },
		{ label: "Abs.", w: 28 },
		{ label: "Leave paid", w: 54 },
	];
	const colRight = cols.map((_, i) => M + cols.slice(0, i + 1).reduce((s, c) => s + c.w, 0) - 4);
	const rowH = 18;
	const perPage = 22;

	const drawRow = (page: PDFPage, y: number, cells: string[], bold: boolean, colors: ReturnType<typeof rgb>[] = []) => {
		cells.forEach((text, i) => {
			const f = bold ? fontBold : font;
			const t = toWinAnsi(text);
			const x = i === 0 ? M + 4 : colRight[i] - f.widthOfTextAtSize(t, 8);
			page.drawText(t, { x, y, size: 8, font: f, color: colors[i] ?? ink });
		});
	};
	const cellsFor = (name: string, v: typeof summary.totals) => [
		name,
		...[v.basic, v.housing, v.transportation, v.phone, v.otherAllowances, v.bonuses, v.incentives, v.overtime, v.gross].map((n) => n.toFixed(2)),
		v.deductions ? `-${v.deductions.toFixed(2)}` : "0.00",
		v.net.toFixed(2),
		String(v.present),
		String(v.late),
		String(v.absent),
		v.leaveSalaryPaid ? v.leaveSalaryPaid.toFixed(2) : "0.00",
	];
	// Deductions / late / absent only stand out when non-zero
	const colorsFor = (v: typeof summary.totals) => [ink, ink, ink, ink, ink, ink, ink, ink, ink, ink, v.deductions ? red : ink, green, ink, v.late ? amber : ink, v.absent ? red : ink, ink];

	const pageCount = Math.max(1, Math.ceil(summary.rows.length / perPage));
	for (let p = 0; p < pageCount; p++) {
		const page = doc.addPage([W, H]);
		drawHeader(page, fontBold, font, `Monthly Salary Summary — ${monthLabel(month)}`, `Generated ${todayYmdDubai()} by ${actor.name} · Amounts in AED · Page ${p + 1} of ${pageCount}`, W);

		let y = H - M - 80;
		drawRow(page, y, cols.map((c) => c.label), true, cols.map(() => subt));
		y -= 6;
		page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1, color: line });

		for (const row of summary.rows.slice(p * perPage, (p + 1) * perPage)) {
			y -= rowH;
			drawRow(page, y, cellsFor((row.hasProfile ? row.fullName : `${row.fullName} *`).slice(0, 20), row), false, colorsFor(row));
			page.drawLine({ start: { x: M, y: y - 6 }, end: { x: W - M, y: y - 6 }, thickness: 0.5, color: line });
		}

		if (p === pageCount - 1) {
			y -= rowH + 4;
			page.drawRectangle({ x: M, y: y - 6, width: W - 2 * M, height: rowH, color: rgb(0.95, 0.96, 0.97) });
			drawRow(page, y, cellsFor(`TOTAL (${summary.rows.length})`, summary.totals), true, colorsFor(summary.totals));
			if (summary.rows.some((r) => !r.hasProfile)) {
				page.drawText("* No HR profile — salary fields are 0.", { x: M, y: y - 28, size: 8, font, color: subt });
			}
			page.drawText("Other/gen. = itemised 'Other' allowances plus the older general (not itemised) allowance. Gross = basic + allowances (housing, transport, phone, other/gen.) + bonuses + incentives + overtime.", { x: M, y: y - 40, size: 8, font, color: subt });
			page.drawText("Leave paid = leave salary paid with a payment date in this month; it is not part of Net Pay.", { x: M, y: y - 52, size: 8, font, color: subt });
		}
	}

	return finish(doc, `salary-summary-${month}.pdf`);
}

// ─────────────────────────── 3. Accounting clearance form ───────────────────────────

export async function exportClearancePdf(userId: number): Promise<PdfResult> {
	const admin = await requireHrAccess();
	if (!admin) return { success: false, message: "Only admins can export reports." };

	const clearanceMonth = currentMonthDubai();
	const [user, profile, allowanceItems, penalties, bonuses, leaveRecords] = await Promise.all([
		prismaClient.user.findUnique({ where: { id: userId }, select: { fullName: true, username: true } }),
		prismaClient.employeeProfile.findUnique({ where: { userId } }),
		getAllowanceItemsForMonth(userId, clearanceMonth),
		prismaClient.penalty.findMany({ where: { userId }, orderBy: { createdAt: "desc" } }),
		prismaClient.bonus.findMany({ where: { userId }, orderBy: { createdAt: "desc" } }),
		getLeaveSalaryRows({ userId }),
	]);
	if (!user) return { success: false, message: "Employee not found." };

	const leave = computeLeaveSalary(
		{ basicSalary: profile?.basicSalary ?? 0, joiningDate: profile?.joiningDate ?? null, leaveSalaryOverride: profile?.leaveSalaryOverride ?? null },
		penalties.filter((p) => p.type === "LEAVE_SALARY_DEDUCTION" && p.amount !== null).map((p) => p.amount!)
	);
	// What HR has recorded as owed and paid (the Leave Salary tab), kept apart from the automatic accrual above
	const leaveTotals = totalsOf(leaveRecords);

	const doc = await PDFDocument.create();
	const font = await doc.embedFont(StandardFonts.Helvetica);
	const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
	const subtitle = `Employee: ${user.fullName} (@${user.username}) · Generated ${todayYmdDubai()} by ${admin.name}`;

	// The form can run past one page (many itemised allowances, penalties, bonuses, leave-salary records): `ensure` starts a new page
	// (with the header again) whenever the next block would run into the bottom margin.
	let page = doc.addPage([A4W, A4H]);
	drawHeader(page, fontBold, font, "Accounting Clearance Form", subtitle, A4W);
	let y = A4H - M - 90;
	const BOTTOM = M + 24;
	const ensure = (space: number) => {
		if (y - space >= BOTTOM) return;
		page = doc.addPage([A4W, A4H]);
		drawHeader(page, fontBold, font, "Accounting Clearance Form (continued)", subtitle, A4W);
		y = A4H - M - 90;
	};
	const section = (title: string) => {
		ensure(26 + 6 + 18 * 2); // the heading plus at least two rows, so a heading never sits alone at the bottom
		y -= 26;
		page.drawText(title, { x: M, y, size: 11, font: fontBold, color: ink });
		y -= 6;
		page.drawLine({ start: { x: M, y }, end: { x: A4W - M, y }, thickness: 0.75, color: line });
	};
	const row = (label: string, value: string, color = ink) => {
		ensure(18);
		y -= 18;
		page.drawText(toWinAnsi(label).slice(0, 70), { x: M + 6, y, size: 9.5, font, color: subt });
		page.drawText(toWinAnsi(value), { x: A4W - M - 130, y, size: 9.5, font: fontBold, color });
	};
	const note = (text: string) => {
		ensure(14);
		y -= 14;
		page.drawText(toWinAnsi(text), { x: M + 6, y, size: 8, font, color: subt });
	};
	const money = (n: number) => `AED ${n.toFixed(2)}`;

	section("Current Salary");
	row("Basic salary", money(profile?.basicSalary ?? 0));
	// Same figures as this month's payslip, so the form shows the itemised allowances too (not only the older lump sum).
	const current = computePayslip({ basicSalary: profile?.basicSalary ?? 0, allowances: profile?.allowances ?? 0, allowanceItems, bonuses: [], penalties: [] });
	if (allowanceItems.length === 0) {
		row("Allowances", money(current.allowances));
	} else {
		for (const a of allowanceItems) row(allowanceName(a), money(a.amount));
		if (current.allowanceBreakdown.general > 0) row("General allowance (not itemised)", money(current.allowanceBreakdown.general));
	}
	row("Monthly total (basic + allowances)", money(current.basic + current.allowances));

	section("Leave Salary - automatic accrual (by service)");
	row(leave.isOverridden ? "Accrued (admin override)" : `Accrued (${leave.completedYears} completed years x basic)`, money(leave.accrued));
	row("Leave-salary deductions", `- ${money(leave.deducted)}`, red);
	row("Balance", money(leave.balance), green);
	note("An estimate from the joining date. It is not reduced by the records below.");

	section(`Leave Salary - HR records (${leaveRecords.length})`);
	if (leaveRecords.length === 0) row("None recorded", "-");
	for (const r of leaveRecords) {
		row(`${r.entitlementYear}: due ${money(r.due)}, paid ${money(r.paidAmount)}`, r.outstanding > 0 ? `Unpaid ${money(r.outstanding)}` : "Paid in full", r.outstanding > 0 ? red : green);
	}
	if (leaveRecords.length > 0) {
		row("Leave salary due (all records, incl. arrears)", money(leaveTotals.due));
		row("Leave salary paid", money(leaveTotals.paid), green);
		row("Leave salary outstanding", money(leaveTotals.outstanding), leaveTotals.outstanding > 0 ? red : green);
	}

	section(`Penalties (${penalties.length})`);
	if (penalties.length === 0) row("None recorded", "-");
	for (const p of penalties.slice(0, 12)) {
		row(`${p.effectiveMonth} · ${p.type.replace(/_/g, " ").toLowerCase()} · by ${p.decidedBy}${p.isAutomatic ? " (auto)" : ""}`, p.amount !== null ? `- ${money(p.amount)}` : "-", red);
	}
	if (penalties.length > 12) row(`… and ${penalties.length - 12} more`, "");

	section(`Bonuses, incentives and overtime (${bonuses.length})`);
	if (bonuses.length === 0) row("None recorded", "-");
	for (const b of bonuses.slice(0, 8)) {
		row(`${b.month} · ${PAY_KIND_LABELS[b.kind]}${b.note ? ` · ${b.note}` : ""}`, `+ ${money(b.amount)}`, green);
	}
	if (bonuses.length > 8) row(`… and ${bonuses.length - 8} more`, "");

	// The signature block stays together on one page
	ensure(60 + 24 + 10);
	y -= 60;
	page.drawText("Employee signature: ____________________", { x: M, y, size: 9, font, color: subt });
	page.drawText("Accountant signature: ____________________", { x: A4W / 2 + 10, y, size: 9, font, color: subt });
	y -= 24;
	page.drawText("Manager signature: ____________________", { x: M, y, size: 9, font, color: subt });
	page.drawText(`Date: ${todayYmdDubai()}`, { x: A4W / 2 + 10, y, size: 9, font, color: subt });

	// Page numbers once the page count is known
	const pages = doc.getPages();
	pages.forEach((pg, i) => {
		const label = `Page ${i + 1} of ${pages.length}`;
		pg.drawText(label, { x: A4W - M - font.widthOfTextAtSize(label, 8), y: M - 14, size: 8, font, color: subt });
	});

	return finish(doc, `clearance-${user.username}.pdf`);
}

// ─────────────────────────── 4. Passport handover form ───────────────────────────

export async function exportHandoverPdf(handoverId: number): Promise<PdfResult> {
	const admin = await requireHrAccess();
	if (!admin) return { success: false, message: "Only admins can export reports." };

	const handover = await prismaClient.passportHandover.findUnique({
		where: { id: handoverId },
		include: { user: { select: { fullName: true, username: true } } },
	});
	if (!handover) return { success: false, message: "Handover not found." };

	const doc = await PDFDocument.create();
	const font = await doc.embedFont(StandardFonts.Helvetica);
	const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
	const page = doc.addPage([A4W, A4H]);

	drawHeader(page, fontBold, font, `Passport Handover Form #${handover.id}`, `Employee: ${handover.user.fullName} (@${handover.user.username}) · Status: ${handover.status.replace(/_/g, " ")}`, A4W);

	let y = A4H - M - 90;
	const row = (label: string, value: string) => {
		y -= 18;
		page.drawText(label, { x: M + 6, y, size: 9.5, font, color: subt });
		page.drawText(toWinAnsi(value), { x: M + 170, y, size: 9.5, font: fontBold, color: ink });
	};

	row("Requested at", dubaiStamp(handover.requestedAt));
	if (handover.requestReason) row("Reason", handover.requestReason.slice(0, 70));
	if (handover.approvedAt) row("Approved at", dubaiStamp(handover.approvedAt));
	if (handover.handedOverAt) row("Handed over at", dubaiStamp(handover.handedOverAt));
	if (handover.returnedAt) row("Returned at", dubaiStamp(handover.returnedAt));
	if (handover.handledByAdminName) row("Handled by", handover.handledByAdminName);
	if (handover.notes) row("Notes", handover.notes.slice(0, 70));

	const drawSignature = async (title: string, dataUrl: string | null, x: number, yTop: number, dateLabel?: string) => {
		const boxW = (A4W - 2 * M - 20) / 2;
		const boxH = 90;
		page.drawRectangle({ x, y: yTop - boxH, width: boxW, height: boxH, borderColor: line, borderWidth: 1 });
		page.drawText(title, { x: x + 8, y: yTop - 16, size: 8.5, font: fontBold, color: subt });
		if (dateLabel) {
			// Top-right corner, clear of the signature image (which stays below yTop - 22)
			const w = font.widthOfTextAtSize(dateLabel, 8.5);
			page.drawText(dateLabel, { x: x + boxW - 8 - w, y: yTop - 16, size: 8.5, font, color: ink });
		}
		if (dataUrl) {
			try {
				let b64 = dataUrl;
				if (b64.startsWith("data:")) b64 = b64.split(",")[1];
				// pdf-lib hangs on corrupt PNGs, so stored data is checked before embedding
				if (!isValidSignature(`data:image/png;base64,${b64}`)) throw new Error("Invalid signature image");
				const img = await doc.embedPng(Buffer.from(b64, "base64"));
				const scale = Math.min((boxW - 20) / img.width, (boxH - 30) / img.height);
				page.drawImage(img, { x: x + 10, y: yTop - boxH + 8, width: img.width * scale, height: img.height * scale });
			} catch {
				page.drawText("(signature could not be rendered)", { x: x + 8, y: yTop - boxH / 2, size: 8, font, color: subt });
			}
		} else {
			page.drawText("(not signed)", { x: x + 8, y: yTop - boxH / 2, size: 8, font, color: subt });
		}
	};

	y -= 40;
	page.drawText("Handover signatures (passport given to employee)", { x: M, y, size: 10.5, font: fontBold, color: ink });
	y -= 10;
	await drawSignature("Employee", handover.employeeSignatureHandoverBase64, M, y);
	await drawSignature("Admin", handover.adminSignatureHandoverBase64, M + (A4W - 2 * M - 20) / 2 + 20, y);
	y -= 120;

	page.drawText("Return signatures (passport back in company custody)", { x: M, y, size: 10.5, font: fontBold, color: ink });
	y -= 10;
	// Blank line when not yet returned so it can be filled in by hand on a printed copy
	const returnDate = `Return date: ${handover.returnedAt ? todayYmdDubai(handover.returnedAt) : "____________"}`;
	await drawSignature("Employee", handover.employeeSignatureReturnBase64, M, y, returnDate);
	await drawSignature("Admin", handover.adminSignatureReturnBase64, M + (A4W - 2 * M - 20) / 2 + 20, y, returnDate);

	return finish(doc, `passport-handover-${handover.id}-${handover.user.username}.pdf`);
}

// ─────────────────────────── 5. Leave request form ───────────────────────────

export async function exportLeavePdf(leaveId: number): Promise<PdfResult> {
	const admin = await requireHrAccess();
	if (!admin) return { success: false, message: "Only admins can export reports." };

	const leave = await prismaClient.leaveRequest.findUnique({
		where: { id: leaveId },
		include: { user: { select: { fullName: true, username: true, employeeProfile: { select: { joiningDate: true } } } } },
	});
	if (!leave) return { success: false, message: "Leave request not found." };

	const doc = await PDFDocument.create();
	const font = await doc.embedFont(StandardFonts.Helvetica);
	const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
	const page = doc.addPage([A4W, A4H]);

	drawHeader(page, fontBold, font, `Leave Request Form #${leave.id}`, `Employee: ${leave.user.fullName} (@${leave.user.username}) · Status: ${LEAVE_STATUS_LABELS[leave.status] ?? leave.status}`, A4W);

	let y = A4H - M - 90;
	const row = (label: string, value: string) => {
		y -= 18;
		page.drawText(label, { x: M + 6, y, size: 9.5, font, color: subt });
		page.drawText(toWinAnsi(value), { x: M + 170, y, size: 9.5, font: fontBold, color: ink });
	};
	const joining = leave.user.employeeProfile?.joiningDate;

	row("Type of leave", LEAVE_TYPE_LABELS[leave.type] ?? leave.type);
	row("From", formatLeaveDate(leave.startDate));
	row("To", formatLeaveDate(leave.endDate));
	row("Number of days", `${leave.days} calendar day${leave.days === 1 ? "" : "s"}`);
	if (leave.reason) row("Reason", leave.reason.replace(/\s+/g, " ").slice(0, 70));
	row("Joining date", joining ? todayYmdDubai(joining) : "Not on record");
	row(leave.createdByAdminName ? "Recorded by" : "Requested on", leave.createdByAdminName ?? todayYmdDubai(leave.createdAt));
	if (leave.decidedByName && (leave.status === "APPROVED" || leave.status === "REJECTED")) {
		row(leave.status === "APPROVED" ? "Approved by" : "Rejected by", `${leave.decidedByName}${leave.decidedAt ? ` on ${todayYmdDubai(leave.decidedAt)}` : ""}`);
	}
	if (leave.decisionNote) row("Note", leave.decisionNote.replace(/\s+/g, " ").slice(0, 70));

	y -= 40;
	if (!leave.signatureRequired) {
		page.drawText("Signatures not required: the employee had less than 2 years of service when this leave was requested.", { x: M, y, size: 9.5, font, color: subt });
		return finish(doc, `leave-${leave.id}-${leave.user.username}.pdf`);
	}

	page.drawText("Signatures (required: 2+ years of service or joining date not on record)", { x: M, y, size: 10.5, font: fontBold, color: ink });
	y -= 10;

	const boxW = (A4W - 2 * M - 20) / 2;
	const boxH = 90;
	const drawSignature = async (title: string, dataUrl: string | null, x: number, dateLabel: string) => {
		page.drawRectangle({ x, y: y - boxH, width: boxW, height: boxH, borderColor: line, borderWidth: 1 });
		page.drawText(title, { x: x + 8, y: y - 16, size: 8.5, font: fontBold, color: subt });
		const w = font.widthOfTextAtSize(dateLabel, 8.5);
		page.drawText(dateLabel, { x: x + boxW - 8 - w, y: y - 16, size: 8.5, font, color: ink });
		if (!dataUrl) {
			page.drawText("(not signed)", { x: x + 8, y: y - boxH / 2, size: 8, font, color: subt });
			return;
		}
		try {
			if (!isValidSignature(dataUrl)) throw new Error("Invalid signature image");
			const img = await doc.embedPng(Buffer.from(dataUrl.split(",")[1] ?? "", "base64"));
			const scale = Math.min((boxW - 20) / img.width, (boxH - 30) / img.height);
			page.drawImage(img, { x: x + 10, y: y - boxH + 8, width: img.width * scale, height: img.height * scale });
		} catch {
			page.drawText("(signature could not be rendered)", { x: x + 8, y: y - boxH / 2, size: 8, font, color: subt });
		}
	};

	const signedOn = (d: Date | null) => `Date: ${d ? todayYmdDubai(d) : "____________"}`;
	// Employee signs when requesting (or on HR's screen when recorded); admin signs when deciding
	await drawSignature("Employee", leave.employeeSignatureBase64, M, signedOn(leave.employeeSignatureBase64 ? (leave.createdByAdminName ? leave.decidedAt : leave.createdAt) : null));
	await drawSignature("Admin", leave.adminSignatureBase64, M + boxW + 20, signedOn(leave.adminSignatureBase64 ? leave.decidedAt : null));

	// A signature certifies the type and dates it was given for: say so when HR changed them afterwards
	if (leave.editedAfterSigningAt) {
		let ny = y - boxH - 22;
		const warn = (text: string, f = font) => {
			page.drawText(toWinAnsi(text), { x: M, y: ny, size: 9, font: f, color: ink });
			ny -= 13;
		};
		warn(`EDITED AFTER SIGNING on ${todayYmdDubai(leave.editedAfterSigningAt)}${leave.editedAfterSigningBy ? ` by ${leave.editedAfterSigningBy}` : ""}.`, fontBold);
		warn("The signatures above were given for the leave originally recorded as:");
		warn(leave.signedContent ? leave.signedContent.replace(/ → /g, " to ") : "(not recorded)");
		warn("The type and dates printed at the top of this form are the current ones.");
	}

	return finish(doc, `leave-${leave.id}-${leave.user.username}.pdf`);
}

// ─────────────────────────── 6. Joint letter ───────────────────────────

/** Greedy word-wrap of one paragraph to a max width (long words are hard-split). */
function wrapLine(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
	const words = text.split(/\s+/).filter(Boolean);
	const lines: string[] = [];
	let current = "";
	for (let word of words) {
		while (font.widthOfTextAtSize(word, size) > maxWidth) {
			let cut = word.length - 1;
			while (cut > 1 && font.widthOfTextAtSize(word.slice(0, cut), size) > maxWidth) cut--;
			if (current) {
				lines.push(current);
				current = "";
			}
			lines.push(word.slice(0, cut));
			word = word.slice(cut);
		}
		const candidate = current ? `${current} ${word}` : word;
		if (font.widthOfTextAtSize(candidate, size) <= maxWidth) current = candidate;
		else {
			lines.push(current);
			current = word;
		}
	}
	lines.push(current);
	return lines;
}

export async function exportJointLetterPdf(letterId: number): Promise<PdfResult> {
	const admin = await requireHrAccess();
	if (!admin) return { success: false, message: "Only admins can export reports." };

	const letter = await prismaClient.jointLetter.findUnique({
		where: { id: letterId },
		include: {
			user: { select: { fullName: true, username: true } },
			penalty: { select: { type: true, amount: true, effectiveMonth: true, details: true } },
		},
	});
	if (!letter) return { success: false, message: "Joint letter not found." };

	const doc = await PDFDocument.create();
	const font = await doc.embedFont(StandardFonts.Helvetica);
	const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
	const contentW = A4W - 2 * M;

	let page = doc.addPage([A4W, A4H]);
	drawHeader(page, fontBold, font, `${JOINT_LETTER_TYPE_LABELS[letter.type] ?? letter.type} #${letter.id}`, `Joint letter · Date: ${formatLeaveDate(letter.letterDate)}`, A4W);
	let y = A4H - M - 92;
	const ensure = (needed: number) => {
		if (y - needed < M) {
			page = doc.addPage([A4W, A4H]);
			y = A4H - M;
		}
	};
	// Long values (subject up to 150 chars, penalty details) wrap under the label instead of running off the page
	const field = (label: string, value: string) => {
		page.drawText(label, { x: M, y, size: 10, font, color: subt });
		for (const text of wrapLine(toWinAnsi(value), fontBold, 10, contentW - 70)) {
			page.drawText(text, { x: M + 70, y, size: 10, font: fontBold, color: ink });
			y -= 14;
		}
		y -= 2;
	};

	field("To:", `${letter.user.fullName} (@${letter.user.username})`);
	field("Subject:", letter.subject);
	if (letter.penalty) field("Penalty:", describePenalty(letter.penalty));
	y -= 14;

	// Body — paragraphs kept, long lines wrapped, continues onto new pages
	const size = 10.5;
	const leading = 15;
	for (const paragraph of letter.body.replace(/\r\n/g, "\n").split("\n")) {
		if (!paragraph.trim()) {
			y -= leading * 0.6;
			continue;
		}
		for (const text of wrapLine(toWinAnsi(paragraph), font, size, contentW)) {
			ensure(leading);
			page.drawText(text, { x: M, y, size, font, color: ink });
			y -= leading;
		}
	}

	// Signatures (kept together on one page)
	const boxW = (contentW - 20) / 2;
	const boxH = 90;
	ensure(boxH + 50);
	y -= 30;
	page.drawText("Signatures", { x: M, y, size: 10.5, font: fontBold, color: ink });
	y -= 10;
	const signedOn = `Date: ${letter.signedAt ? todayYmdDubai(letter.signedAt) : "____________"}`;
	const drawSignature = async (title: string, dataUrl: string | null, x: number) => {
		page.drawRectangle({ x, y: y - boxH, width: boxW, height: boxH, borderColor: line, borderWidth: 1 });
		page.drawText(title, { x: x + 8, y: y - 16, size: 8.5, font: fontBold, color: subt });
		const w = font.widthOfTextAtSize(signedOn, 8.5);
		page.drawText(signedOn, { x: x + boxW - 8 - w, y: y - 16, size: 8.5, font, color: ink });
		if (!dataUrl) return; // unsigned: blank box to sign on paper
		try {
			if (!isValidSignature(dataUrl)) throw new Error("Invalid signature image");
			const img = await doc.embedPng(Buffer.from(dataUrl.split(",")[1] ?? "", "base64"));
			const scale = Math.min((boxW - 20) / img.width, (boxH - 30) / img.height);
			page.drawImage(img, { x: x + 10, y: y - boxH + 8, width: img.width * scale, height: img.height * scale });
		} catch {
			page.drawText("(signature could not be rendered)", { x: x + 8, y: y - boxH / 2, size: 8, font, color: subt });
		}
	};
	await drawSignature(`Employee — ${toWinAnsi(letter.user.fullName).slice(0, 28)}`, letter.employeeSignatureBase64, M);
	await drawSignature(`For the company — ${toWinAnsi(letter.signedByAdminName ?? letter.createdByName).slice(0, 22)}`, letter.adminSignatureBase64, M + boxW + 20);

	return finish(doc, `joint-letter-${letter.id}-${letter.user.username}.pdf`);
}

// ─────────────────────────── Leave salary (list / statement) ───────────────────────────

export interface LeaveSalaryExportFilter {
	userId?: number;
	year?: number;
	status?: string;
}

/** Checks the filter sent by the browser and loads the matching records (everything is re-validated here). */
async function loadLeaveSalaryExport(filter: LeaveSalaryExportFilter): Promise<{ rows: LeaveSalaryRow[]; label: string } | { error: string }> {
	const f = filter ?? {};
	if (f.userId !== undefined && !(Number.isInteger(f.userId) && f.userId > 0)) return { error: "Invalid employee." };
	if (f.year !== undefined && !(Number.isInteger(f.year) && f.year >= 2000 && f.year <= 2100)) return { error: "Invalid year." };
	const status = f.status ? LEAVE_SALARY_STATUSES.find((s) => s === f.status) : undefined;
	if (f.status && !status) return { error: "Invalid status." };

	const rows = await getLeaveSalaryRows({ userId: f.userId, year: f.year, status });
	const parts = [f.userId !== undefined ? (rows[0]?.fullName ?? `Employee #${f.userId}`) : "All employees", f.year !== undefined ? `Year ${f.year}` : "All years", status ? LEAVE_SALARY_STATUS_LABELS[status] : "All statuses"];
	return { rows, label: parts.join(" · ") };
}

export async function exportLeaveSalaryXlsx(filter: LeaveSalaryExportFilter): Promise<PdfResult> {
	const actor = await requireHrAccess();
	if (!actor) return { success: false, message: "Not authorized to export reports." };
	const data = await loadLeaveSalaryExport(filter);
	if ("error" in data) return { success: false, message: data.error };

	const wb = buildLeaveSalaryWorkbook(data.rows, data.label);
	return { success: true, fileName: `leave-salary${filter?.userId ? `-employee-${filter.userId}` : ""}${filter?.year ? `-${filter.year}` : ""}.xlsx`, base64: await workbookToBase64(wb), mime: XLSX_MIME };
}

export async function exportLeaveSalaryPdf(filter: LeaveSalaryExportFilter): Promise<PdfResult> {
	const actor = await requireHrAccess();
	if (!actor) return { success: false, message: "Not authorized to export reports." };
	const data = await loadLeaveSalaryExport(filter);
	if ("error" in data) return { success: false, message: data.error };
	const { rows } = data;

	// Landscape A4
	const W = A4H;
	const H = A4W;
	const doc = await PDFDocument.create();
	const font = await doc.embedFont(StandardFonts.Helvetica);
	const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

	const cols = [
		{ label: "Employee", w: 150 },
		{ label: "Year", w: 34 },
		{ label: "Days", w: 36 },
		{ label: "Daily rate", w: 56 },
		{ label: "Leave salary", w: 66 },
		{ label: "Arrears", w: 62 },
		{ label: "Total due", w: 68 },
		{ label: "Paid", w: 62 },
		{ label: "Unpaid", w: 62 },
		{ label: "Last paid", w: 62 },
		{ label: "Status", w: 80 },
	];
	const colRight = cols.map((_, i) => M + cols.slice(0, i + 1).reduce((s, c) => s + c.w, 0) - 4);
	const rowH = 18;
	const perPage = 22;
	const m2 = (n: number) => n.toFixed(2);

	const drawRow = (page: PDFPage, y: number, cells: string[], bold: boolean, colors: ReturnType<typeof rgb>[] = []) => {
		cells.forEach((text, i) => {
			const f = bold ? fontBold : font;
			const t = toWinAnsi(text);
			const x = i === 0 ? M + 4 : colRight[i] - f.widthOfTextAtSize(t, 9);
			page.drawText(t, { x, y, size: 9, font: f, color: colors[i] ?? ink });
		});
	};

	const totals = totalsOf(rows);
	const pageCount = Math.max(1, Math.ceil(rows.length / perPage));
	for (let p = 0; p < pageCount; p++) {
		const page = doc.addPage([W, H]);
		drawHeader(page, fontBold, font, "Leave Salary", `${data.label} · Generated ${todayYmdDubai()} by ${actor.name} · Amounts in AED · Page ${p + 1} of ${pageCount}`, W);

		let y = H - M - 80;
		drawRow(page, y, cols.map((c) => c.label), true, cols.map(() => subt));
		y -= 6;
		page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1, color: line });

		for (const r of rows.slice(p * perPage, (p + 1) * perPage)) {
			y -= rowH;
			drawRow(
				page,
				y,
				[r.fullName.slice(0, 30), String(r.entitlementYear), String(r.leaveDays), m2(r.dailyRate), m2(r.amount), r.arrearsAmount > 0 ? m2(r.arrearsAmount) : "-", m2(r.due), m2(r.paidAmount), m2(r.outstanding), r.paymentDate ?? "-", LEAVE_SALARY_STATUS_LABELS[r.status]],
				false,
				[ink, ink, ink, ink, ink, ink, ink, green, r.outstanding > 0 ? amber : ink, ink, r.status === "PAID" ? green : amber]
			);
			page.drawLine({ start: { x: M, y: y - 6 }, end: { x: W - M, y: y - 6 }, thickness: 0.5, color: line });
		}

		if (rows.length === 0) page.drawText("No leave salary records match.", { x: M + 4, y: y - 24, size: 10, font, color: subt });

		if (p === pageCount - 1 && rows.length > 0) {
			y -= rowH + 4;
			page.drawRectangle({ x: M, y: y - 6, width: W - 2 * M, height: rowH, color: rgb(0.95, 0.96, 0.97) });
			drawRow(page, y, [`TOTAL (${rows.length} record${rows.length === 1 ? "" : "s"})`, "", String(totals.days), "", m2(totals.amount), m2(totals.arrearsAmount), m2(totals.due), m2(totals.paid), m2(totals.outstanding), "", ""], true, [ink, ink, ink, ink, ink, ink, ink, green, totals.outstanding > 0 ? amber : ink, ink, ink]);
			page.drawText("Leave salary = basic salary / 30 x leave days (amount can be edited). Total due = leave salary + arrears. Unpaid = total due - paid.", { x: M, y: y - 28, size: 8, font, color: subt });
		}
	}

	return finish(doc, `leave-salary${filter?.userId ? `-employee-${filter.userId}` : ""}${filter?.year ? `-${filter.year}` : ""}.pdf`);
}
