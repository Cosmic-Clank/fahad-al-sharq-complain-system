// Restock of several items on one supplier invoice (client-safe: the form and the server action share these rules).
// Each line is still its own ADD InventoryTransaction (so Restock Costs, item history and every total work as before);
// the lines of one invoice share ONE bill file (`billPath`), one VAT setting, one supplier name, one note and one createdAt.
import { z } from "zod";
import { MAX_RESTOCK_COST } from "@/lib/inventory-bill-rules";

/** Most lines one invoice may hold. */
export const MAX_RESTOCK_LINES = 30;

/** Validation and result messages (keep in sync with lib/messages-ar.ts). */
export const MULTI_RESTOCK_MESSAGES = {
	noLines: "Add at least one item to restock.",
	tooManyLines: `At most ${MAX_RESTOCK_LINES} items can be restocked on one invoice.`,
	itemRequired: "Choose an item on every line, or remove the empty line.",
	duplicateItem: "Each item can be on only one line. Put its whole quantity on one line.",
	quantityInvalid: "Enter a quantity greater than 0 on every line.",
	amountInvalid: "Enter the amount from the invoice (more than 0 AED) on every line.",
	totalTooHigh: "That invoice total looks too high. Please check the amounts.",
	itemMissing: "One of the items no longer exists. Reload the page and try again.",
	linesInvalid: "The lines could not be read. Reload the page and try again.",
	failed: "Failed to restock the items. Please try again.",
} as const;

/** "Restocked 3 items on one invoice (total AED 1,234.50 incl. VAT)." (Arabic via a pattern in lib/messages-ar.ts) */
export function multiRestockSavedMessage(count: number, total: number): string {
	const aed = total.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
	return `Restocked ${count} ${count === 1 ? "item" : "items"} on one invoice (total AED ${aed} incl. VAT).`;
}

/** One line as the form sends it: the amount is as printed on the invoice, read with the invoice's VAT setting. */
export const multiRestockLineSchema = z.object({
	itemId: z.number({ invalid_type_error: MULTI_RESTOCK_MESSAGES.itemRequired }).int(MULTI_RESTOCK_MESSAGES.itemRequired).positive(MULTI_RESTOCK_MESSAGES.itemRequired),
	quantity: z.number({ invalid_type_error: MULTI_RESTOCK_MESSAGES.quantityInvalid }).finite(MULTI_RESTOCK_MESSAGES.quantityInvalid).positive(MULTI_RESTOCK_MESSAGES.quantityInvalid).max(1_000_000, MULTI_RESTOCK_MESSAGES.quantityInvalid),
	amount: z.number({ invalid_type_error: MULTI_RESTOCK_MESSAGES.amountInvalid }).finite(MULTI_RESTOCK_MESSAGES.amountInvalid).positive(MULTI_RESTOCK_MESSAGES.amountInvalid).max(MAX_RESTOCK_COST, MULTI_RESTOCK_MESSAGES.totalTooHigh),
});

export const multiRestockLinesSchema = z
	.array(multiRestockLineSchema)
	.min(1, MULTI_RESTOCK_MESSAGES.noLines)
	.max(MAX_RESTOCK_LINES, MULTI_RESTOCK_MESSAGES.tooManyLines)
	.refine((lines) => new Set(lines.map((l) => l.itemId)).size === lines.length, MULTI_RESTOCK_MESSAGES.duplicateItem);

export type MultiRestockLine = z.infer<typeof multiRestockLineSchema>;
