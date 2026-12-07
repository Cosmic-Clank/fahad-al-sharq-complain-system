// Validation for creating an inventory request with one or more item lines (shared by the form and the server action).
import { z } from "zod";

export const MAX_REQUEST_LINES = 30;

export const requestLineSchema = z.object({
	inventoryId: z.string().min(1, "Please select an item"),
	quantity: z.coerce.number().finite().positive("Quantity must be greater than 0"),
});

export const requestBatchSchema = z.object({
	/** The building's id (Buildings.id as text), or STOCK_VALUE for technician stock */
	buildingId: z.string().min(1, "Please select a building (or Stock)").max(20, "Please select a building (or Stock)"),
	location: z.string().max(100).optional().or(z.literal("")),
	technicianName: z.string().max(100).optional().or(z.literal("")),
	reason: z.string().max(500).optional().or(z.literal("")),
	notes: z.string().max(1000).optional().or(z.literal("")),
	lines: z.array(requestLineSchema).min(1, "Add at least one item").max(MAX_REQUEST_LINES, `A request can have at most ${MAX_REQUEST_LINES} items`),
});

export type RequestBatchInput = z.input<typeof requestBatchSchema>;
