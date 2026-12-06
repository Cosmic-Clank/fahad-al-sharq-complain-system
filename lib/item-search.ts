import { z } from "zod";

/** Longest search text we accept (URL ?q= and typed input). */
export const ITEM_SEARCH_MAX = 100;

/** Zod schema for the `?q=` search text: trimmed, capped, empty → undefined. Never throws. */
export const itemSearchSchema = z
	.string()
	.transform((s) => s.trim().slice(0, ITEM_SEARCH_MAX))
	.transform((s) => (s === "" ? undefined : s));

/** Parse a raw `?q=` value (string, array or undefined) into a clean query, or undefined. */
export function parseItemSearch(raw: unknown): string | undefined {
	const first = Array.isArray(raw) ? raw[0] : raw;
	const parsed = itemSearchSchema.safeParse(first);
	return parsed.success ? parsed.data : undefined;
}

/**
 * Case-insensitive partial match on item name OR code. Every whitespace-separated word of the query
 * must appear in the name or the code ("pipe 15" finds "PVC Pipe 15mm"). An empty query matches all.
 * Codes shown as "-" in tables mean "no code" and are ignored.
 */
export function matchesItemSearch(query: string | undefined, itemName: string, itemCode?: string | null): boolean {
	const words = (query ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
	if (words.length === 0) return true;
	const code = !itemCode || itemCode === "-" ? "" : itemCode;
	const haystack = `${itemName} ${code}`.toLowerCase();
	return words.every((w) => haystack.includes(w));
}
