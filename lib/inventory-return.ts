// Technician returns: items handed back from a technician's own stock to the warehouse.
// Client-safe (no server imports): shared by the forms, the lists and the server actions.
//
// A return is a header (`InventoryReturn`: technician, status, notes) with one `InventoryReturnItem` per item.
// Created PENDING by the technician (their stock is NOT moved yet); the warehouse confirms it (RECEIVED) or rejects
// it, and ADMIN / INVENTORY_MANAGER can also record one directly (created RECEIVED). Status is stored, not derived.
import { z } from "zod";

export const MAX_RETURN_LINES = 30;
export const MAX_RETURN_NOTE_LENGTH = 500;

export type ReturnStatus = "PENDING" | "RECEIVED" | "REJECTED" | "CANCELLED";

export const RETURN_STATUS_LABEL: Record<ReturnStatus, string> = {
	PENDING: "Pending",
	RECEIVED: "Received",
	REJECTED: "Rejected",
	CANCELLED: "Cancelled",
};

export const RETURN_STATUS_STYLE: Record<ReturnStatus, string> = {
	PENDING: "bg-yellow-100 text-yellow-800",
	RECEIVED: "bg-green-100 text-green-800",
	REJECTED: "bg-red-100 text-red-800",
	CANCELLED: "bg-gray-100 text-gray-700",
};

/** Messages shown to users (every one has its Arabic in lib/messages-ar.ts). */
export const RETURN_MESSAGES = {
	unauthorized: "Unauthorized. Please log in.",
	approversOnly: "Only admins and the inventory manager can receive returns.",
	notFound: "Return not found.",
	notPending: "Only pending returns can be confirmed, rejected or cancelled.",
	noItems: "Add at least one item to return.",
	tooManyItems: `A return can have at most ${MAX_RETURN_LINES} items.`,
	selectItem: "Please select an item",
	quantityPositive: "Quantity must be greater than 0",
	wholeNumber: "Quantity must be a whole number for items counted in pieces.",
	duplicateItem: "The same item is listed more than once. Combine the quantities into one line.",
	noteLong: `The note must be at most ${MAX_RETURN_NOTE_LENGTH} characters long.`,
	chooseTechnician: "Choose the technician.",
	technicianNotFound: "Technician not found.",
	itemNotFound: "Item not found.",
	receivedRange: "The received quantity must be between 0 and the quantity handed back.",
	nothingReceived: "At least one item must be received. Reject the return instead if nothing came back.",
	created: "Return sent. The warehouse will confirm it once it has received the items.",
	received: "Return received. Stock updated.",
	recorded: "Return recorded. Stock updated.",
	rejected: "Return rejected.",
	cancelled: "Return cancelled.",
	createFailed: "Failed to send the return. Please try again.",
	confirmFailed: "Failed to confirm the return. Please try again.",
	rejectFailed: "Failed to reject the return. Please try again.",
	cancelFailed: "Failed to cancel the return. Please try again.",
	recordFailed: "Failed to record the return. Please try again.",
} as const;

/** One item line as typed in a form (the item id arrives as text from the picker). */
export const returnLineSchema = z.object({
	inventoryId: z.coerce.number({ invalid_type_error: RETURN_MESSAGES.selectItem }).int(RETURN_MESSAGES.selectItem).positive(RETURN_MESSAGES.selectItem),
	quantity: z.coerce.number({ invalid_type_error: RETURN_MESSAGES.quantityPositive }).finite(RETURN_MESSAGES.quantityPositive).positive(RETURN_MESSAGES.quantityPositive),
});

const noteField = z.string().trim().max(MAX_RETURN_NOTE_LENGTH, RETURN_MESSAGES.noteLong).optional().or(z.literal(""));

export const createReturnSchema = z.object({
	reason: noteField,
	lines: z.array(returnLineSchema).min(1, RETURN_MESSAGES.noItems).max(MAX_RETURN_LINES, RETURN_MESSAGES.tooManyItems),
});

/** Admin / inventory manager records a return at the counter for a technician. */
export const directReturnSchema = createReturnSchema.extend({
	employeeId: z.coerce.number({ invalid_type_error: RETURN_MESSAGES.chooseTechnician }).int(RETURN_MESSAGES.chooseTechnician).positive(RETURN_MESSAGES.chooseTechnician),
});

export const confirmReturnSchema = z.object({
	returnId: z.number().int().positive(RETURN_MESSAGES.notFound),
	/** Quantity actually accepted per item (default: all of it). Only this moves; the rest stays in the technician's stock. */
	received: z
		.array(z.object({ inventoryId: z.number().int().positive(), quantity: z.number().finite().min(0, RETURN_MESSAGES.receivedRange) }))
		.max(MAX_RETURN_LINES)
		.optional(),
	note: noteField,
});

export const rejectReturnSchema = z.object({
	returnId: z.number().int().positive(RETURN_MESSAGES.notFound),
	reason: noteField,
});

export type ReturnLineInput = z.input<typeof returnLineSchema>;
export type CreateReturnInput = z.input<typeof createReturnSchema>;
export type DirectReturnInput = z.input<typeof directReturnSchema>;

export interface ReturnRowLike {
	status: string;
	createdAt: Date | string;
	items: unknown[];
}

/** Counts for the date filter: returns per status (and item lines when different). */
export function countReturns(rows: ReturnRowLike[]) {
	const count = (s: ReturnStatus) => rows.filter((r) => r.status === s).length;
	return {
		requests: rows.length,
		pending: count("PENDING"),
		approved: count("RECEIVED"),
		rejected: count("REJECTED"),
		cancelled: count("CANCELLED"),
		lines: rows.reduce((n, r) => n + r.items.length, 0),
	};
}

/** Where each role handles returns (null for roles that don't). */
export function returnsPathForRole(role: string): string | null {
	if (role === "ADMIN") return "/dashboard/admin/inventory/returns";
	if (role === "INVENTORY_MANAGER") return "/dashboard/inventory_manager/returns";
	return null;
}

export const EMPLOYEE_RETURNS_PATH = "/dashboard/employee/returns";
