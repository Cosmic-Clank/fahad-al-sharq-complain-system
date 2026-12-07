// Client-safe description of the inventory list exports (Download PDF / Excel): which list, which
// filters. Shared by the download buttons and the server action, which validates it again with Zod.

import { z } from "zod";
import { PO_FILTERS } from "./purchase-orders";
import { ITEM_SEARCH_MAX } from "./item-search";

/** Largest export we build. Excel is cheap; a PDF this size is already ~100+ pages, so it is capped lower. */
export const MAX_EXPORT_ROWS_XLSX = 20000;
export const MAX_EXPORT_ROWS_PDF = 5000;
/** Rows a list PAGE loads at most (the rest is reached through the filters / the Excel download); the page says so when it cuts. */
export const LIST_PAGE_CAP = 2000;

/** "Showing the newest 2,000 of 5,321 rows." — one wording for pages and files. */
export function cappedNotice(noun: string, shown: number, total: number): string {
	return `Showing the newest ${shown.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} ${noun}; older ones are not shown.`;
}

export const EXPORT_MESSAGES = {
	notAuthorized: "Not authorized to export this list.",
	invalid: "These filters can't be exported. Reload the page and try again.",
	failed: "Failed to export the list. Please try again.",
	tooManyPdf: `Too many rows for a PDF (the limit is ${MAX_EXPORT_ROWS_PDF}). Use Download Excel, or narrow the filters.`,
	tooManyXlsx: `Too many rows to export (the limit is ${MAX_EXPORT_ROWS_XLSX}). Narrow the filters.`,
} as const;

// a real calendar day, not just the right shape ("2026-13-99" is refused)
const ymd = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/)
	.refine((s) => {
		const d = new Date(`${s}T00:00:00Z`);
		return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
	});
const range = z.object({
	range: z.enum(["all", "today", "yesterday", "week", "month", "custom"]).default("all"),
	from: ymd.optional(),
	to: ymd.optional(),
});

export const TRANSACTION_TYPES = ["ADD", "REMOVE", "REQUEST", "ADJUST", "RETURN", "PURCHASE_RETURN"] as const;

const format = z.enum(["xlsx", "pdf"]);

export const inventoryExportSchema = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("items"), format, q: z.string().max(ITEM_SEARCH_MAX * 4).optional(), group: z.string().max(20).optional() }),
	z.object({ kind: z.literal("low-stock"), format }),
	z.object({ kind: z.literal("transactions"), format, type: z.enum(TRANSACTION_TYPES).optional(), request: z.number().int().positive().max(2147483647).optional() }),
	z.object({ kind: z.literal("requests"), format, status: z.enum(["ALL", "PENDING", "APPROVED", "REJECTED", "PARTIAL"]).default("ALL") }).merge(range),
	z.object({ kind: z.literal("returns"), format, status: z.enum(["ALL", "PENDING", "RECEIVED", "REJECTED", "CANCELLED"]).default("ALL") }).merge(range),
	z.object({
		kind: z.literal("purchase-orders"),
		format,
		status: z.enum(PO_FILTERS.map((f) => f.value) as [string, ...string[]]).default("all"),
		supplier: z.number().int().positive().optional(),
	}),
	z.object({ kind: z.literal("restock-costs"), format, from: ymd.optional(), to: ymd.optional() }),
	z.object({ kind: z.literal("purchase-returns"), format, from: ymd.optional(), to: ymd.optional() }),
]);

export type InventoryExportInput = z.input<typeof inventoryExportSchema>;
export type InventoryExportKind = InventoryExportInput["kind"];
