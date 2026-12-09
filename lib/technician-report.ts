// Technician activity report: periods, input validation and the pure maths (client-safe, no database).
// The database side is lib/technician-report-server.ts, the PDF / Excel side lib/technician-report-files.ts.
// See docs/ARCHITECTURE.md → "Technician activity report" for what each figure means.
import { z } from "zod";
import { addDaysYmd, isRealYmd } from "./request-date-range";
import { dubaiDayEnd, dubaiDayStart } from "./dubai-time";

export const PERIOD_MODES = ["DAY", "WEEK", "MONTH", "CUSTOM", "YEAR"] as const;
export type PeriodMode = (typeof PERIOD_MODES)[number];

export const PERIOD_MODE_LABELS: Record<PeriodMode, string> = {
	DAY: "Day",
	WEEK: "Week (Mon-Sun)",
	MONTH: "Month",
	CUSTOM: "Custom range",
	YEAR: "Year",
};

/** Day / week / month / custom reports list every job, so the range is limited (a year summary has no limit but one year). */
export const MAX_DETAIL_DAYS = 366;
/** A visit left open, or longer than this, is not counted as working time (see `classifyVisit`). */
export const MAX_COUNTED_VISIT_HOURS = 12;
/** Response notes / descriptions are cut to this many characters in the report. */
export const NOTE_MAX_CHARS = 300;
export const DESCRIPTION_MAX_CHARS = 160;
/** A job list longer than this is refused for the PDF (the Excel file has no such limit). */
export const MAX_PDF_JOB_ROWS = 4000;

const DUBAI_OFFSET_MS = 4 * 60 * 60 * 1000;

// ───────────────────────────── input ─────────────────────────────

const ymd = z.string().refine((s) => isRealYmd(s), "Invalid date.");

/** What the page / download buttons send. Everything but `technicianId` and `mode` depends on the mode. */
export const reportInputSchema = z.object({
	technicianId: z.coerce.number().int().positive().max(2147483647),
	mode: z.enum(PERIOD_MODES),
	date: ymd.optional(),
	month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Invalid month.").optional(),
	from: ymd.optional(),
	to: ymd.optional(),
	year: z.coerce.number().int().min(2000).max(2100).optional(),
});
export type ReportInput = z.infer<typeof reportInputSchema>;

export interface ReportPeriod {
	mode: PeriodMode;
	/** Inclusive Dubai days "YYYY-MM-DD" */
	from: string;
	to: string;
	/** First and last instant of those Dubai days */
	start: Date;
	end: Date;
	/** Calendar days in the period */
	days: number;
	/** The year, for YEAR */
	year?: number;
	/** "Week 07/12/2026 - 13/12/2026" */
	label: string;
}

/** "2026-12-06" → "06/12/2026" (day first, as used in the UAE). */
export function dmy(ymdStr: string): string {
	const [y, m, d] = ymdStr.split("-");
	return `${d}/${m}/${y}`;
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export function monthName(month: string): string {
	return `${MONTH_NAMES[Number(month.slice(5, 7)) - 1] ?? month} ${month.slice(0, 4)}`;
}

function daysBetween(from: string, to: string): number {
	return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

function build(mode: PeriodMode, from: string, to: string, label: string, year?: number): ReportPeriod {
	return { mode, from, to, start: dubaiDayStart(from), end: dubaiDayEnd(to), days: daysBetween(from, to), year, label };
}

/** Turns validated input into a period, or says what is missing. */
export function resolvePeriod(input: ReportInput): { ok: true; period: ReportPeriod } | { ok: false; message: string } {
	switch (input.mode) {
		case "DAY": {
			if (!input.date) return { ok: false, message: "Choose a date." };
			return { ok: true, period: build("DAY", input.date, input.date, dmy(input.date)) };
		}
		case "WEEK": {
			if (!input.date) return { ok: false, message: "Choose a date." };
			const dow = new Date(`${input.date}T00:00:00Z`).getUTCDay(); // 0 = Sunday
			const monday = addDaysYmd(input.date, -((dow + 6) % 7));
			const sunday = addDaysYmd(monday, 6);
			return { ok: true, period: build("WEEK", monday, sunday, `Week ${dmy(monday)} - ${dmy(sunday)}`) };
		}
		case "MONTH": {
			if (!input.month) return { ok: false, message: "Choose a month." };
			const first = `${input.month}-01`;
			const last = addDaysYmd(`${addDaysYmd(first, 31).slice(0, 8)}01`, -1);
			return { ok: true, period: build("MONTH", first, last, `${monthName(input.month)} (${dmy(first)} - ${dmy(last)})`) };
		}
		case "CUSTOM": {
			if (!input.from || !input.to) return { ok: false, message: "Choose both dates of the range." };
			let { from, to } = input;
			if (from > to) [from, to] = [to, from];
			if (daysBetween(from, to) > MAX_DETAIL_DAYS) return { ok: false, message: "The range is longer than one year. Choose a shorter range, or use the Year report." };
			return { ok: true, period: build("CUSTOM", from, to, from === to ? dmy(from) : `${dmy(from)} - ${dmy(to)}`) };
		}
		case "YEAR": {
			if (!input.year) return { ok: false, message: "Choose a year." };
			const from = `${input.year}-01-01`;
			const to = `${input.year}-12-31`;
			return { ok: true, period: build("YEAR", from, to, `Year ${input.year} (${dmy(from)} - ${dmy(to)})`, input.year) };
		}
	}
}

/** "YYYY-MM-DD" of the Dubai day an instant falls on. */
export function dubaiYmd(d: Date | number): string {
	const t = typeof d === "number" ? d : d.getTime();
	return new Date(t + DUBAI_OFFSET_MS).toISOString().slice(0, 10);
}

// ───────────────────────────── visits and hours ─────────────────────────────

export interface Visit {
	complaintId: number;
	start: Date;
	end: Date | null;
}

export type VisitKind = "counted" | "open" | "long";

/**
 * Not every visit is a measure of working time. In the recorded data most visits are a few minutes (start and end tapped
 * together), but about one in eight was never ended or ended days later. So:
 *  - counted: has an end, end ≥ start and lasted at most MAX_COUNTED_VISIT_HOURS → its duration is working time;
 *  - open: never ended;
 *  - long: ended more than MAX_COUNTED_VISIT_HOURS after it started (left running overnight / for days).
 * Open and long visits still count as visits (and the job still counts as worked), but add no hours.
 */
export function classifyVisit(v: Pick<Visit, "start" | "end">): VisitKind {
	if (!v.end) return "open";
	const ms = v.end.getTime() - v.start.getTime();
	if (ms < 0) return "long"; // an end before the start is a data error: never count it
	return ms > MAX_COUNTED_VISIT_HOURS * 3_600_000 ? "long" : "counted";
}

export interface TimeCluster {
	/** Start of the first visit of the cluster (ms) */
	startMs: number;
	/** Covered time (ms) */
	ms: number;
}

/**
 * Working time with overlaps counted once. The counted visits of one technician are merged where they overlap
 * (two visits running at the same time are not two hours in an hour); each merged block is attributed to the Dubai
 * day / month of its first visit. The sum of the blocks is the technician's total.
 */
export function mergeCountedVisits(visits: Pick<Visit, "start" | "end">[]): TimeCluster[] {
	const intervals = visits
		.filter((v) => classifyVisit(v) === "counted")
		.map((v) => [v.start.getTime(), v.end!.getTime()] as const)
		.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
	const out: TimeCluster[] = [];
	let curStart = 0;
	let curEnd = 0;
	let open = false;
	for (const [s, e] of intervals) {
		if (!open) {
			curStart = s;
			curEnd = e;
			open = true;
		} else if (s <= curEnd) {
			if (e > curEnd) curEnd = e;
		} else {
			out.push({ startMs: curStart, ms: curEnd - curStart });
			curStart = s;
			curEnd = e;
		}
	}
	if (open) out.push({ startMs: curStart, ms: curEnd - curStart });
	return out;
}

/** Whole minutes, rounded half-up. */
export function toMinutes(ms: number): number {
	return Math.round(ms / 60_000);
}

/** "2 h 05 min", "35 min", "0 min" */
export function formatMinutes(minutes: number): string {
	const m = Math.max(0, Math.round(minutes));
	const h = Math.floor(m / 60);
	const r = m % 60;
	return h > 0 ? `${h} h ${String(r).padStart(2, "0")} min` : `${r} min`;
}

/** Decimal hours with 2 decimals, for Excel. */
export function decimalHours(minutes: number): number {
	return Math.round((minutes / 60) * 100) / 100;
}

export function trimText(text: string, max: number): string {
	const t = text.replace(/\s+/g, " ").trim();
	return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

// ───────────────────────────── report shape ─────────────────────────────

export interface ReportHeader {
	technicianId: number;
	employeeName: string;
	jobTitle: string;
	mode: PeriodMode;
	periodLabel: string;
	from: string;
	to: string;
	/** "08/12/2026, 14:05" Dubai */
	generatedAt: string;
	generatedBy: string;
}

export interface AttendanceFigures {
	/** Calendar days in the period (all days, Fridays included) */
	calendarDays: number;
	/** Days with a PRESENT or LATE entry */
	presentDays: number;
	/** …of which LATE */
	lateDays: number;
	/** Days with an ABSENT entry */
	absentDays: number;
	/** Approved-leave days that have no attendance entry (an entry wins, as on the attendance sheet) */
	leaveDays: number;
	/** Days up to today with no entry and no leave */
	noEntryDays: number;
}

export interface MaterialUse {
	itemName: string;
	/** Printed quantity with unit ("3 pcs") */
	text: string;
}

export interface JobRow {
	complaintId: number;
	/** Dubai days with a visit in the period, "YYYY-MM-DD", ascending */
	visitDays: string[];
	building: string;
	apartment: string;
	isPrivate: boolean;
	description: string;
	visits: number;
	/** Counted working time of this job in the period (minutes) */
	minutes: number;
	/** Visits of this job in the period that add no time: never ended / longer than 12 h */
	openVisits: number;
	longVisits: number;
	/** Current status, as the complaint lists compute it */
	status: "Completed" | "In Progress";
	materials: MaterialUse[];
	/** The technician's own responses in the period, trimmed */
	notes: string;
}

export interface MaterialTotal {
	itemName: string;
	/** Total printed with the item's unit */
	text: string;
	/** Jobs it was used on */
	jobs: number;
}

export interface DetailedTotals {
	jobs: number;
	visits: number;
	/** Counted working time, overlaps once (minutes) */
	minutes: number;
	openVisits: number;
	longVisits: number;
	/** Distinct Dubai days with at least one visit */
	daysWithVisits: number;
	/** Materials logged on the listed jobs: lines and distinct items */
	materialLines: number;
}

export interface DetailedReport {
	kind: "detail";
	header: ReportHeader;
	attendance: AttendanceFigures;
	totals: DetailedTotals;
	jobs: JobRow[];
	materials: MaterialTotal[];
}

export interface YearMonthRow {
	month: string; // "YYYY-MM"
	jobs: number;
	visits: number;
	minutes: number;
	daysPresent: number;
	leaveDays: number;
	penaltyCount: number;
	/** AED, salary / leave-salary deductions only (a ticket removal has no amount) */
	penaltyAmount: number;
	/** AED, bonuses + incentives + overtime paid for that payslip month */
	bonusAmount: number;
}

export interface YearReport {
	kind: "year";
	header: ReportHeader;
	months: YearMonthRow[];
	/** Year totals: `jobs` counts a job once even when it was worked in two months */
	totals: Omit<YearMonthRow, "month"> & { openVisits: number; longVisits: number; daysWithVisits: number };
}

export type TechnicianReport = DetailedReport | YearReport;

// ───────────────────────────── money ─────────────────────────────

/** Sum of AED amounts in whole fils (no float drift). */
export function sumAed(values: number[]): number {
	let fils = 0;
	for (const v of values) fils += Math.round(v * 100);
	return fils / 100;
}

/** Printed when the HR profile has no job title */
export const JOB_TITLE_FALLBACK = "-";
