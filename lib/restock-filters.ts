// Date filters of the Restock Costs report (?from=YYYY-MM-DD&to=YYYY-MM-DD). Client-safe.
import { isRealYmd } from "./request-date-range";

export interface RestockCostFilters {
	from?: string; // "YYYY-MM-DD"
	to?: string;
}

/**
 * The filters as the report will use them: an empty box is "not set", and a date that is not a real calendar
 * day ("2026-02-30", "abc") is dropped and named in `ignored`, so a hand-typed URL can't crash the page.
 */
export function cleanRestockFilters(filters: RestockCostFilters): { from?: string; to?: string; ignored: string[] } {
	const ignored: string[] = [];
	const pick = (label: string, v: string | undefined) => {
		if (v === undefined || v === "") return undefined;
		if (isRealYmd(v)) return v;
		ignored.push(`${label} "${String(v).slice(0, 20)}"`);
		return undefined;
	};
	const from = pick("From", filters.from);
	const to = pick("To", filters.to);
	return { from, to, ignored };
}
