// Airline-ticket entitlement period ("payment year"), e.g. 2026–2027. Client-safe (no server imports).

export const TICKET_PERIOD_MIN_YEAR = 2000;
export const TICKET_PERIOD_MAX_YEAR = 2100;
/** The end year may be the start year or up to this many years later. */
export const TICKET_PERIOD_MAX_SPAN = 5;

export const TICKET_PERIOD_MESSAGES = {
	required: "Enter the ticket period (start and end year).",
	whole: "The ticket period years must be whole numbers.",
	range: `The ticket period years must be between ${TICKET_PERIOD_MIN_YEAR} and ${TICKET_PERIOD_MAX_YEAR}.`,
	order: "The period end year cannot be before the start year.",
	span: `The period can cover at most ${TICKET_PERIOD_MAX_SPAN + 1} years.`,
} as const;

/** "2026–2027" (en dash); the same year twice shows "2026–2026"; a ticket recorded before periods existed shows "—". */
export function formatTicketPeriod(start: number | null | undefined, end: number | null | undefined): string {
	if (start == null || end == null) return "—";
	return `${start}–${end}`;
}

/** Default end year for a start year: the next year (2026 → 2027). */
export function defaultPeriodEnd(startYear: number): number {
	return startYear + 1;
}

/** Returns an error message, or null when the pair is valid. */
export function validateTicketPeriod(start: unknown, end: unknown): string | null {
	if (start === null || start === undefined || start === "" || end === null || end === undefined || end === "") return TICKET_PERIOD_MESSAGES.required;
	const s = Number(start);
	const e = Number(end);
	if (!Number.isFinite(s) || !Number.isFinite(e) || !Number.isInteger(s) || !Number.isInteger(e)) return TICKET_PERIOD_MESSAGES.whole;
	if (s < TICKET_PERIOD_MIN_YEAR || s > TICKET_PERIOD_MAX_YEAR || e < TICKET_PERIOD_MIN_YEAR || e > TICKET_PERIOD_MAX_YEAR + TICKET_PERIOD_MAX_SPAN) return TICKET_PERIOD_MESSAGES.range;
	if (e < s) return TICKET_PERIOD_MESSAGES.order;
	if (e - s > TICKET_PERIOD_MAX_SPAN) return TICKET_PERIOD_MESSAGES.span;
	return null;
}
