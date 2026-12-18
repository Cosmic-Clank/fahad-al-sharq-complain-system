// Admin corrections of saved warehouse records: restocks and purchase-order deliveries.
// Client-safe (no server imports): shared by the edit dialogs and the server actions so the
// browser and the server apply the same rules.
//
// How a correction is stored: the original ADD transaction is changed IN PLACE (so Restock Costs,
// PO totals and item history show the corrected numbers). The first quantity correction keeps the
// quantity first recorded in `originalQuantity`; `editedAt` / `editedByName` say who changed it and
// the activity log holds every old → new value. A voided restock stays in the table with
// `voidedAt` / `voidReason` and is left out of every total.
import { z } from "zod";
import { BILL_MESSAGES, MAX_RESTOCK_COST } from "./inventory-bill-rules";
import { todayYmdDubai } from "./hr-dates";
import { isValidQtyForUnit , type UnitRef } from "./inventory-units";
import { isRealYmd } from "./stock-adjustment";
import { MAX_PO_LINE_COST } from "./purchase-orders";
import { VAT_MESSAGES, vatModeField, vatRateField, vatRateOptionalField, type VatMode, type VatRateChoice } from "./vat";

export const DUBAI_OFFSET_MS = 4 * 60 * 60 * 1000;
export const EARLIEST_RESTOCK_DATE = "2020-01-01";
export const MAX_SUPPLIER_NAME = 120;
export const MAX_RESTOCK_NOTE = 1000;
export const MAX_VOID_REASON = 500;

/** Notes the system writes for stock that is not a restock (opening stock, old quantity edits). */
export const NOT_RESTOCK_NOTES = ["Initial inventory addition", "Manual adjustment via edit"];
export const DEFAULT_RESTOCK_NOTE = "Restocked via restock form";

export const WAREHOUSE_EDIT_MESSAGES = {
	notAuthorized: "Only admins can edit or void warehouse records.",
	notFound: "Restock not found.",
	notRestock: "Only restocks can be edited here.",
	alreadyVoided: "This restock was already voided.",
	isDelivery: "This restock is a delivery on a purchase order. Edit it from the purchase order.",
	notDelivery: "This is not a delivery on a purchase order.",
	changedMeanwhile: "This record was changed by someone else meanwhile. Reload the page and try again.",
	quantityRequired: "Enter the quantity.",
	quantityInvalid: "The quantity must be more than 0.",
	quantityWhole: "Quantity must be a whole number for this unit.",
	costRequired: BILL_MESSAGES.costRequired,
	costInvalid: BILL_MESSAGES.costInvalid,
	costTooHigh: BILL_MESSAGES.costTooHigh,
	dateRequired: "Choose the date of the restock.",
	dateInvalid: "Enter a valid date.",
	dateFuture: "The date can't be in the future.",
	dateTooOld: "The date is too far in the past.",
	supplierTooLong: `Must be at most ${MAX_SUPPLIER_NAME} characters long`,
	noteTooLong: `Must be at most ${MAX_RESTOCK_NOTE} characters long`,
	billRemoved: BILL_MESSAGES.billRequired,
	reasonRequired: "Please give a reason for voiding.",
	reasonShort: "The reason must be at least 3 characters long.",
	reasonLong: `Must be at most ${MAX_VOID_REASON} characters long`,
	nothingChanged: "Nothing was changed.",
	saved: "Restock saved.",
	voided: "Restock voided and its stock taken back.",
	deliverySaved: "Delivery saved.",
	deliveryVoided: "Delivery voided and its stock taken back.",
	deliveryNotEditable: "Deliveries can only be corrected on partly received, received or closed orders.",
	deliveryLinesInvalid: "The delivery lines are not valid. Reload the page and try again.",
	deliveryAllZero: "Set at least one item to a quantity above 0, or void the whole delivery.",
	deliveryTooMuch: "The corrected quantity is more than was ordered for this item.",
	deliveryCostTotalZero: "The total cost of the delivery must be more than 0 AED.",
	poLineLost: "The order line for this delivery no longer exists.",
	poAdminOnly: "Only admins can change an order after it has been delivered.",
	poFrozenLines: "Closed and cancelled orders can only change the supplier, dates, notes and prices.",
	poReceivedLine: "Items that were already delivered can't be removed, and their quantity can't go below what was received.",
	poSaved: "Purchase order saved.",
	billFileRequired: "Choose the new bill file.",
	billReplaced: "Bill replaced.",
	billAttached: "Bill attached.",
	failed: "Something went wrong. Please try again.",
} as const;

/** After replacing the one bill of an invoice restocked together (Arabic via a pattern in lib/messages-ar.ts). */
export function sharedBillReplacedMessage(lines: number): string {
	return `Bill replaced on all ${lines} items of this invoice.`;
}

/** Single restock (not on a purchase order): the form the admin fills in. Values are the input's text. */
export function restockEditSchema(unit: UnitRef, opts: { costOptional: boolean; vatOptional: boolean }) {
	const M = WAREHOUSE_EDIT_MESSAGES;
	const required = (v: unknown) => (v === "" || v === null || v === undefined ? undefined : v);
	return z
		.object({
			quantity: z.preprocess(
				required,
				z.coerce.number({ required_error: M.quantityRequired, invalid_type_error: M.quantityRequired }).finite(M.quantityInvalid).positive(M.quantityInvalid).max(1_000_000, M.quantityInvalid)
			),
			cost: opts.costOptional
				? z.preprocess(
						required,
						z.coerce.number({ invalid_type_error: M.costInvalid }).finite().positive(M.costInvalid).max(MAX_RESTOCK_COST, M.costTooHigh).optional()
					)
				: z.preprocess(
						required,
						z.coerce.number({ required_error: M.costRequired, invalid_type_error: M.costRequired }).finite().positive(M.costInvalid).max(MAX_RESTOCK_COST, M.costTooHigh)
					),
			/** Only a helper in the form: the price per unit and the total cost follow each other */
			unitPrice: z.string().optional(),
			/** 5 or 0; empty ("not recorded") only for a restock that has no VAT breakdown yet */
			vatRate: opts.vatOptional ? vatRateOptionalField : vatRateField,
			/** whether `cost` is typed with VAT included or excluded */
			vatMode: vatModeField,
			date: restockDateField,
			supplierName: z.string().trim().max(MAX_SUPPLIER_NAME, M.supplierTooLong).optional(),
			notes: z.string().trim().max(MAX_RESTOCK_NOTE, M.noteTooLong).optional(),
		})
		.superRefine((data, ctx) => {
			if (data.quantity !== undefined && !isValidQtyForUnit(data.quantity, unit)) {
				ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["quantity"], message: M.quantityWhole });
			}
			// A cost added to a restock that had none is new data: it needs its VAT like any new restock
			if (opts.costOptional && data.cost !== undefined && data.vatRate === undefined) {
				ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["vatRate"], message: VAT_MESSAGES.rateRequired });
			}
		});
}

export const restockDateField = z
	.string({ required_error: WAREHOUSE_EDIT_MESSAGES.dateRequired })
	.trim()
	.min(1, { message: WAREHOUSE_EDIT_MESSAGES.dateRequired })
	.superRefine((value, ctx) => {
		if (!isRealYmd(value)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: WAREHOUSE_EDIT_MESSAGES.dateInvalid });
		else if (value > todayYmdDubai()) ctx.addIssue({ code: z.ZodIssueCode.custom, message: WAREHOUSE_EDIT_MESSAGES.dateFuture });
		else if (value < EARLIEST_RESTOCK_DATE) ctx.addIssue({ code: z.ZodIssueCode.custom, message: WAREHOUSE_EDIT_MESSAGES.dateTooOld });
	});

export type RestockEditValues = { quantity: string; cost: string; unitPrice: string; vatRate: VatRateChoice; vatMode: VatMode; date: string; supplierName: string; notes: string };

export const voidReasonSchema = z
	.string({ required_error: WAREHOUSE_EDIT_MESSAGES.reasonRequired })
	.trim()
	.min(1, WAREHOUSE_EDIT_MESSAGES.reasonRequired)
	.min(3, WAREHOUSE_EDIT_MESSAGES.reasonShort)
	.max(MAX_VOID_REASON, WAREHOUSE_EDIT_MESSAGES.reasonLong);

/** Dubai calendar day ("YYYY-MM-DD") of a moment. */
export function dubaiDayOf(d: Date): string {
	return new Date(d.getTime() + DUBAI_OFFSET_MS).toISOString().slice(0, 10);
}

/** The same Dubai time of day as `original`, on the Dubai day `ymd` (used to change a restock's date), never later than now. */
export function moveToDubaiDay(original: Date, ymd: string): Date {
	const dubaiMs = original.getTime() + DUBAI_OFFSET_MS;
	const timeOfDay = ((dubaiMs % 86_400_000) + 86_400_000) % 86_400_000;
	const moved = new Date(Date.parse(`${ymd}T00:00:00Z`) + timeOfDay - DUBAI_OFFSET_MS);
	// Moving to today must not land later than now (the date field only checks the day, not the time)
	const now = new Date();
	return moved > now ? now : moved;
}

/** The text part of a restock's note: "Restocked via restock form" counts as no note. */
export function userNoteOf(notes: string | null): string {
	return !notes || notes === DEFAULT_RESTOCK_NOTE ? "" : notes;
}

/** Price per unit shown next to a total cost (2 decimals); "" when it can't be worked out. */
export function unitPriceText(cost: number | null | undefined, quantity: number): string {
	if (cost === null || cost === undefined || !Number.isFinite(cost) || !(quantity > 0)) return "";
	return String(Math.round((cost / quantity) * 100) / 100);
}

/**
 * A received delivery on a purchase order: per item the quantity (0 = it did not arrive: the line is voided) and cost,
 * plus the delivery's date and note. `units` = the unit of each line, in order.
 */
export function deliveryEditSchema(units: UnitRef[], opts: { vatOptional: boolean }) {
	const M = WAREHOUSE_EDIT_MESSAGES;
	const blank = (v: unknown) => (v === "" || v === null || v === undefined ? undefined : v);
	return z
		.object({
			lines: z.array(
				z.object({
					quantity: z.preprocess(blank, z.coerce.number({ required_error: M.quantityRequired, invalid_type_error: M.quantityRequired }).finite(M.quantityInvalid).min(0, M.quantityInvalid).max(1_000_000, M.quantityInvalid)),
					cost: z.preprocess(blank, z.coerce.number({ required_error: M.costRequired, invalid_type_error: M.costRequired }).finite(M.costInvalid).min(0, M.costInvalid).max(MAX_PO_LINE_COST, M.costTooHigh)),
				})
			),
			/** One VAT setting for the whole delivery (it is one bill); empty only when its lines have no VAT breakdown yet */
			vatRate: opts.vatOptional ? vatRateOptionalField : vatRateField,
			vatMode: vatModeField,
			date: restockDateField,
			notes: z.string().trim().max(500, "Must be at most 500 characters long").optional(),
		})
		.superRefine((data, ctx) => {
			data.lines.forEach((l, i) => {
				if (l.quantity > 0 && !isValidQtyForUnit(l.quantity, units[i] ?? "PIECES")) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["lines", i, "quantity"], message: M.quantityWhole });
			});
			const arriving = data.lines.filter((l) => l.quantity > 0);
			if (arriving.length === 0) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["lines", 0, "quantity"], message: M.deliveryAllZero });
			else if (arriving.reduce((s, l) => s + l.cost, 0) <= 0) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["lines", 0, "cost"], message: M.deliveryCostTotalZero });
		});
}

export type DeliveryEditValues = { lines: { quantity: string; cost: string }[]; vatRate: VatRateChoice; vatMode: VatMode; date: string; notes: string };
