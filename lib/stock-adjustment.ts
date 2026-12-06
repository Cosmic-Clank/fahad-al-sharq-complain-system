// Stock adjustments: correcting the system quantity of an item to the quantity actually counted.
// Client-safe (no server imports): shared by the Adjust-stock dialog and the server action so the
// browser and the server apply the same rules. Each adjustment is stored as an InventoryTransaction
// of type ADJUST whose `quantity` is the SIGNED difference (after - before), with quantityBefore,
// quantityAfter, reason and adjustmentDate filled in.
import { z } from "zod";
import { isValidQtyForUnit , type UnitRef } from "./inventory-units";
import { todayYmdDubai } from "./hr-dates";

export const ADJUSTMENT_MESSAGES = {
	unauthorized: "Only admins and the inventory manager can adjust stock.",
	countedRequired: "Enter the counted quantity.",
	countedInvalid: "The counted quantity must be 0 or more.",
	countedWhole: "Quantity must be a whole number for this unit",
	reasonRequired: "Please give a reason for the adjustment.",
	reasonShort: "The reason must be at least 3 characters long.",
	reasonLong: "The reason must be at most 500 characters long.",
	dateRequired: "Choose the adjustment date.",
	dateInvalid: "Enter a valid adjustment date.",
	dateFuture: "The adjustment date can't be in the future.",
	dateTooOld: "The adjustment date is too far in the past.",
	nothingToAdjust: "The counted quantity is the same as the system quantity. Nothing to adjust.",
	itemNotFound: "Item not found.",
	failed: "Failed to adjust the stock. Please try again.",
};

/** Largest counted quantity accepted (guards against typos like 10000000). */
export const MAX_ADJUSTED_QUANTITY = 1_000_000;
/** Earliest adjustment date accepted. */
export const EARLIEST_ADJUSTMENT_DATE = "2020-01-01";
export const MAX_REASON_LENGTH = 500;

/** "YYYY-MM-DD" that is a real calendar day. */
export function isRealYmd(value: string): boolean {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
	const d = new Date(`${value}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Counted quantity as typed (text from the input). Blank is "missing", never 0. */
const countedQuantityField = z.preprocess(
	(v) => (v === "" || v === null || v === undefined ? undefined : v),
	z.coerce
		.number({ required_error: ADJUSTMENT_MESSAGES.countedRequired, invalid_type_error: ADJUSTMENT_MESSAGES.countedRequired })
		.finite({ message: ADJUSTMENT_MESSAGES.countedInvalid })
		.min(0, { message: ADJUSTMENT_MESSAGES.countedInvalid })
		.max(MAX_ADJUSTED_QUANTITY, { message: ADJUSTMENT_MESSAGES.countedInvalid })
);

const reasonField = z
	.string({ required_error: ADJUSTMENT_MESSAGES.reasonRequired })
	.trim()
	.min(1, { message: ADJUSTMENT_MESSAGES.reasonRequired })
	.min(3, { message: ADJUSTMENT_MESSAGES.reasonShort })
	.max(MAX_REASON_LENGTH, { message: ADJUSTMENT_MESSAGES.reasonLong });

const dateField = z
	.string({ required_error: ADJUSTMENT_MESSAGES.dateRequired })
	.trim()
	.min(1, { message: ADJUSTMENT_MESSAGES.dateRequired })
	.superRefine((value, ctx) => {
		if (!isRealYmd(value)) {
			ctx.addIssue({ code: z.ZodIssueCode.custom, message: ADJUSTMENT_MESSAGES.dateInvalid });
		} else if (value > todayYmdDubai()) {
			ctx.addIssue({ code: z.ZodIssueCode.custom, message: ADJUSTMENT_MESSAGES.dateFuture });
		} else if (value < EARLIEST_ADJUSTMENT_DATE) {
			ctx.addIssue({ code: z.ZodIssueCode.custom, message: ADJUSTMENT_MESSAGES.dateTooOld });
		}
	});

/** The three things the user fills in. `unit` decides whether decimals are allowed. */
export function adjustmentFormSchema(unit: UnitRef) {
	return z
		.object({ countedQuantity: countedQuantityField, reason: reasonField, adjustmentDate: dateField })
		.superRefine((data, ctx) => {
			if (!isValidQtyForUnit(data.countedQuantity, unit)) {
				ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["countedQuantity"], message: ADJUSTMENT_MESSAGES.countedWhole });
			}
		});
}

export type AdjustmentFormValues = { countedQuantity: string; reason: string; adjustmentDate: string };

/** What the server action takes: the form plus the item and the quantity the user saw. */
export const adjustStockInputSchema = z.object({
	itemId: z.number().int().positive(),
	/** The system quantity the user was looking at; the adjustment is refused if stock no longer matches it */
	expectedQuantity: z.number().finite(),
	countedQuantity: countedQuantityField,
	reason: reasonField,
	adjustmentDate: dateField,
});

export type AdjustStockInput = { itemId: number; expectedQuantity: number; countedQuantity: number | string; reason: string; adjustmentDate: string };

/** "2026-12-05" -> "05 Dec 2026" without going through a timezone. */
export function formatYmd(ymd: string | null | undefined): string {
	if (!ymd || !isRealYmd(ymd)) return ymd ?? "-";
	const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
	const [y, m, d] = ymd.split("-").map(Number);
	return `${String(d).padStart(2, "0")} ${months[m - 1]} ${y}`;
}
