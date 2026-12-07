// Date range for the inventory-request lists (today / yesterday / this week /
// this month / custom days), always in Dubai calendar days. The range lives in the
// URL (?range=today | ?range=custom&from=2026-12-01&to=2026-12-06) so a filtered
// list can be bookmarked or shared. Pure functions, usable on server and client.
import { dubaiDayEnd, dubaiDayStart } from "./dubai-time";

export type RangeKey = "all" | "today" | "yesterday" | "week" | "month" | "custom";

export const RANGE_PRESETS: { key: Exclude<RangeKey, "custom">; label: string }[] = [
	{ key: "all", label: "All time" },
	{ key: "today", label: "Today" },
	{ key: "yesterday", label: "Yesterday" },
	{ key: "week", label: "This week" },
	{ key: "month", label: "This month" },
];

const DUBAI_OFFSET_MS = 4 * 60 * 60 * 1000;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

export interface ResolvedRange {
	key: RangeKey;
	/** Inclusive Dubai days, "YYYY-MM-DD"; null for "all". */
	from: string | null;
	to: string | null;
	/** Exact instants (start of first day .. end of last day); null for "all". */
	start: Date | null;
	end: Date | null;
	/** Human text, e.g. "Today (06/12/2026)" or "01/12/2026 – 06/12/2026". */
	label: string;
}

/** Today's date in Dubai as "YYYY-MM-DD". */
export function dubaiTodayYmd(now: Date = new Date()): string {
	return new Date(now.getTime() + DUBAI_OFFSET_MS).toISOString().slice(0, 10);
}

export function addDaysYmd(ymd: string, days: number): string {
	const d = new Date(`${ymd}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + days);
	return d.toISOString().slice(0, 10);
}

/** A real calendar day in "YYYY-MM-DD" shape ("2026-02-30" and "2026-13-99" are not). */
export function isRealYmd(s: string | null | undefined): s is string {
	if (!s || !YMD.test(s)) return false;
	const d = new Date(`${s}T00:00:00Z`);
	// (an invalid Date has no ISO string: toISOString() would throw)
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** "2026-12-06" -> "06/12/2026" (day first, as used in the UAE). */
function dmy(ymd: string): string {
	const [y, m, d] = ymd.split("-");
	return `${d}/${m}/${y}`;
}

function span(key: RangeKey, from: string, to: string, label: string): ResolvedRange {
	return { key, from, to, start: dubaiDayStart(from), end: dubaiDayEnd(to), label };
}

/**
 * Turns the URL values into a range. Unknown/invalid values mean "all time".
 * "This week" is the whole Monday–Sunday week containing today.
 */
export function resolveRange(
	params: { range?: string | null; from?: string | null; to?: string | null },
	now: Date = new Date(),
): ResolvedRange {
	const today = dubaiTodayYmd(now);
	switch (params.range) {
		case "today":
			return span("today", today, today, `Today (${dmy(today)})`);
		case "yesterday": {
			const y = addDaysYmd(today, -1);
			return span("yesterday", y, y, `Yesterday (${dmy(y)})`);
		}
		case "week": {
			const dow = new Date(`${today}T00:00:00Z`).getUTCDay(); // 0 = Sunday
			const monday = addDaysYmd(today, -((dow + 6) % 7));
			const sunday = addDaysYmd(monday, 6);
			return span("week", monday, sunday, `This week (${dmy(monday)} – ${dmy(sunday)})`);
		}
		case "month": {
			const first = `${today.slice(0, 8)}01`;
			// first + 31 days is always in the next month; that month's 1st minus one day = last day of this month
			const last = addDaysYmd(`${addDaysYmd(first, 31).slice(0, 8)}01`, -1);
			return span("month", first, last, `This month (${dmy(first)} – ${dmy(last)})`);
		}
		case "custom": {
			const a = isRealYmd(params.from) ? params.from : null;
			const b = isRealYmd(params.to) ? params.to : null;
			if (!a && !b) break;
			let from = (a ?? b) as string;
			let to = (b ?? a) as string; // only one date given = that single day
			if (from > to) [from, to] = [to, from];
			return span("custom", from, to, from === to ? dmy(from) : `${dmy(from)} – ${dmy(to)}`);
		}
	}
	return { key: "all", from: null, to: null, start: null, end: null, label: "All time" };
}

export function isInRange(createdAt: Date | string, range: ResolvedRange): boolean {
	if (!range.start || !range.end) return true;
	const t = new Date(createdAt).getTime();
	return t >= range.start.getTime() && t <= range.end.getTime();
}
