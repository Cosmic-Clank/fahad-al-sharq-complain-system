// Purchase returns: goods that were received on a purchase order and are sent back to the supplier.
// Client-safe (no server imports): shared by the "Return to supplier" dialog and the server actions.
//
// How it is stored: a `PurchaseReturn` (PO, Dubai day, reason, credit note file) with `PurchaseReturnItem` lines, one per
// delivery row (an ADD `InventoryTransaction`) the goods come from. Each line also writes a `PURCHASE_RETURN`
// transaction (positive quantity and value) so the item's history shows it, and takes the stock out of the warehouse.
//
// The value credited is NEVER taken from the browser: it is the delivery row's own VAT-inclusive cost, shared out by
// quantity (`allocateReturn`), with the VAT recomputed by lib/vat.ts at the delivery's own rate. The last bit of a
// delivery row takes exactly what is left of its cost and VAT, so returning a whole delivery in pieces cancels it to the fils.
import { z } from "zod";
import { todayYmdDubai } from "./hr-dates";
import { QTY_EPSILON } from "./inventory-units";
import { isRealYmd } from "./stock-adjustment";
import { computeVat } from "./vat";

export const MAX_RETURN_LINES = 50;
export const MAX_RETURN_REASON = 500;
export const EARLIEST_RETURN_DATE = "2020-01-01";

/** "PRT-00012" — the number shown for a purchase return. */
export function purchaseReturnNumber(id: number): string {
	return `PRT-${String(id).padStart(5, "0")}`;
}

/** Validation / result messages (keep in sync with lib/messages-ar.ts). */
export const PURCHASE_RETURN_MESSAGES = {
	notAuthorized: "Only admins and the inventory manager can return goods to a supplier.",
	voidNotAuthorized: "Only admins can void a purchase return.",
	notFound: "Purchase return not found.",
	orderNotFound: "Purchase order not found.",
	notReturnable: "Goods can only be returned on orders that have received deliveries.",
	linesRequired: "Choose at least one item to return.",
	tooManyLines: "A return can have at most 50 items.",
	linesInvalid: "The items to return are not valid. Reload the page and try again.",
	duplicateLine: "Each delivery line can only appear once on a return.",
	quantityInvalid: "The quantity to return must be more than 0.",
	quantityWhole: "Quantity must be a whole number for items counted in pieces.",
	lineMissing: "One of the delivery lines was changed or voided meanwhile. Reload the page and try again.",
	itemDeleted: "This item was deleted from inventory, so it can't be returned.",
	reasonRequired: "Please give the reason for the return.",
	reasonShort: "The reason must be at least 3 characters long.",
	reasonLong: `Must be at most ${MAX_RETURN_REASON} characters long`,
	dateRequired: "Choose the date the goods were returned.",
	dateInvalid: "Enter a valid date.",
	dateFuture: "The date can't be in the future.",
	dateTooOld: "The date is too far in the past.",
	dateBeforeDelivery: "The return date can't be before the delivery it comes from.",
	invalidCreditNote: "Invalid file. Use a photo (JPEG/PNG) or a PDF, max 4.5MB.",
	creditNoteUploadFailed: "Failed to upload the file. Please try again.",
	created: "Purchase return recorded and stock updated.",
	createdAll: "Purchase return recorded. The whole delivery is back with the supplier.",
	alreadyVoided: "This purchase return was already voided.",
	voided: "Purchase return voided and its stock put back.",
	voidReasonRequired: "Please give a reason for voiding.",
	voidReasonShort: "The reason must be at least 3 characters long.",
	deliveryHasReturns: "This delivery has goods returned to the supplier. Void those purchase returns first.",
	failed: "Something went wrong. Please try again.",
} as const;

const M = PURCHASE_RETURN_MESSAGES;

export const returnDateField = z
	.string({ required_error: M.dateRequired })
	.trim()
	.min(1, { message: M.dateRequired })
	.superRefine((value, ctx) => {
		if (!isRealYmd(value)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: M.dateInvalid });
		else if (value > todayYmdDubai()) ctx.addIssue({ code: z.ZodIssueCode.custom, message: M.dateFuture });
		else if (value < EARLIEST_RETURN_DATE) ctx.addIssue({ code: z.ZodIssueCode.custom, message: M.dateTooOld });
	});

export const returnReasonField = z
	.string({ required_error: M.reasonRequired })
	.trim()
	.min(1, M.reasonRequired)
	.min(3, M.reasonShort)
	.max(MAX_RETURN_REASON, M.reasonLong);

export const voidReturnReasonField = z
	.string({ required_error: M.voidReasonRequired })
	.trim()
	.min(1, M.voidReasonRequired)
	.min(3, M.voidReasonShort)
	.max(MAX_RETURN_REASON, M.reasonLong);

/** The items to send back: delivery rows (ADD transactions of the order) with the quantity. */
export const returnLinesSchema = z
	.array(
		z.object({
			transactionId: z.number().int().positive(),
			quantity: z.number({ invalid_type_error: M.quantityInvalid }).finite(M.quantityInvalid).positive(M.quantityInvalid).max(1_000_000, M.quantityInvalid),
		}),
		{ invalid_type_error: M.linesInvalid }
	)
	.min(1, M.linesRequired)
	.max(MAX_RETURN_LINES, M.tooManyLines);

// ───────────────────────── the value of what goes back ─────────────────────────

const toFils = (aed: number) => Math.round(aed * 100);
const fromFils = (fils: number) => fils / 100;
const toMilli = (qty: number) => Math.round(qty * 1000);

/** The delivery row the goods come from (its quantity, VAT-inclusive cost and VAT as stored). */
export interface ReturnSource {
	quantity: number;
	cost: number;
	vatRate: number | null;
	vatAmount: number | null;
}

/** What earlier, still-live returns already took from the same delivery row. */
export interface ReturnedSoFar {
	quantity: number;
	cost: number;
	vatAmount: number;
}

export interface ReturnValue {
	/** AED, VAT included (what is credited) */
	gross: number;
	/** AED; null when the delivery has no VAT breakdown (recorded before VAT was added) */
	vat: number | null;
	net: number | null;
	vatRate: number | null;
	/** this return takes everything that was left of the delivery row */
	takesAll: boolean;
}

/** Quantity of a delivery row that can still go back. */
export function returnableQuantity(sourceQuantity: number, returnedQuantity: number): number {
	const left = Number((sourceQuantity - returnedQuantity).toFixed(3));
	return left < QTY_EPSILON ? 0 : left;
}

/**
 * The value of `quantity` of a delivery row: the row's remaining VAT-inclusive cost shared out by the remaining quantity
 * (rounded half-up to the fils, exact integer maths), with VAT = round(gross × rate ⁄ (100 + rate)) at the delivery's rate.
 * Returning all that is left takes exactly what is left of the cost and the VAT. Throws if `quantity` is not returnable.
 */
export function allocateReturn(source: ReturnSource, done: ReturnedSoFar, quantity: number): ReturnValue {
	const remainingMilli = toMilli(source.quantity) - toMilli(done.quantity);
	const qMilli = toMilli(quantity);
	if (qMilli <= 0 || qMilli > remainingMilli) throw new RangeError("quantity is not returnable");
	const takesAll = qMilli === remainingMilli;
	const remainingGross = Math.max(0, toFils(source.cost) - toFils(done.cost));

	let grossFils: number;
	if (takesAll) {
		grossFils = remainingGross;
	} else {
		const num = BigInt(2) * BigInt(remainingGross) * BigInt(qMilli) + BigInt(remainingMilli);
		grossFils = Number(num / (BigInt(2) * BigInt(remainingMilli)));
	}

	if (source.vatRate === null || source.vatAmount === null) {
		return { gross: fromFils(grossFils), vat: null, net: null, vatRate: null, takesAll };
	}
	const remainingVat = Math.max(0, toFils(source.vatAmount) - toFils(done.vatAmount));
	const vatFils = takesAll ? Math.min(remainingVat, grossFils) : Math.min(toFils(computeVat(fromFils(grossFils), "INCL", source.vatRate).vat), remainingVat, grossFils);
	return { gross: fromFils(grossFils), vat: fromFils(vatFils), net: fromFils(grossFils - vatFils), vatRate: source.vatRate, takesAll };
}

/** Is the whole of what was received on this order back with the supplier? (totals over the order's lines) */
export function returnState(lines: { quantityReceived: number; quantityReturned: number }[]): "NONE" | "PARTLY" | "ALL" {
	const received = lines.reduce((s, l) => s + l.quantityReceived, 0);
	const returned = lines.reduce((s, l) => s + l.quantityReturned, 0);
	if (returned <= QTY_EPSILON) return "NONE";
	return returned >= received - QTY_EPSILON ? "ALL" : "PARTLY";
}

export const RETURN_STATE_LABELS = { PARTLY: "Partly returned", ALL: "Fully returned" } as const;
