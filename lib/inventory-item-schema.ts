// Field rules for creating / editing an inventory item. Every field is
// mandatory (client request) except the minimum stock level — shared by AddInventoryForm and the server
// actions so the browser and the server can never disagree.
import { z } from "zod";
import { findUnit, isValidQtyForUnit, UNIT_KEY_PATTERN, type UnitInfo } from "./inventory-units";

const requiredText = (message: string, max = 100) => z.string({ required_error: message }).trim().min(1, { message }).max(max, { message: `Must be at most ${max} characters long` });

export const INVENTORY_ITEM_MESSAGES = {
	photoRequired: "An item photo is required.",
	unitPriceRequired: "Unit price is required",
	unitPricePositive: "Unit price must be greater than 0",
	minQuantityInvalid: "Minimum stock level must be 0 or more",
	minQuantityWhole: "Minimum stock level must be a whole number for this unit",
	quantityWhole: "Quantity must be a whole number for this unit",
};

/** Largest minimum stock level accepted (guards against typos like 10000000). */
export const MAX_MIN_QUANTITY = 1_000_000;

/** Optional minimum stock level: blank = no low-stock alert. */
export const minQuantityField = z.preprocess(
	(v) => (v === "" || v === null || v === undefined ? undefined : v),
	z.coerce
		.number({ invalid_type_error: INVENTORY_ITEM_MESSAGES.minQuantityInvalid })
		.finite({ message: INVENTORY_ITEM_MESSAGES.minQuantityInvalid })
		.min(0, { message: INVENTORY_ITEM_MESSAGES.minQuantityInvalid })
		.max(MAX_MIN_QUANTITY, { message: INVENTORY_ITEM_MESSAGES.minQuantityInvalid })
		.optional()
);

export const inventoryItemFields = {
	itemName: z.string({ required_error: "Item name is required" }).trim().min(2, { message: "Item name must be at least 2 characters long" }).max(100, { message: "Item name must be at most 100 characters long" }),
	itemCode: requiredText("Item code is required"),
	category: requiredText("Category is required"),
	description: requiredText("Description is required", 1000),
	quantity: z.preprocess(
		(v) => (v === "" || v === null || v === undefined ? undefined : v),
		z.coerce.number({ required_error: "Quantity is required", invalid_type_error: "Quantity is required" }).finite().min(0, { message: "Quantity must be at least 0" })
	),
	// The unit's key: a built-in ("PIECES", "BOX", …) or "CUSTOM:<id>". The server checks a custom unit exists and is active.
	unit: z.string({ required_error: "Unit is required" }).regex(UNIT_KEY_PATTERN, { message: "Unit is required" }),
	// "" from an empty input must not coerce to 0 — treat it as missing
	unitPrice: z.preprocess(
		(v) => (v === "" || v === null || v === undefined ? undefined : v),
		z.coerce.number({ required_error: INVENTORY_ITEM_MESSAGES.unitPriceRequired, invalid_type_error: INVENTORY_ITEM_MESSAGES.unitPriceRequired }).finite().positive({ message: INVENTORY_ITEM_MESSAGES.unitPricePositive })
	),
	supplier: requiredText("Supplier is required"),
	location: requiredText("Location is required"),
	division: z.enum(["DUBAI", "SHARJAH"], { required_error: "Division is required" }),
	minQuantity: minQuantityField,
	// Place in the item-group tree: blank = no group (the server checks the group exists)
	groupId: z.preprocess((v) => (v === "" || v === null || v === undefined ? undefined : v), z.coerce.number().int().positive().optional()),
};

/**
 * Quantity (and minimum) must suit the unit: whole numbers unless the unit allows decimals. `units` is
 * the list the form/server knows about; a custom unit that isn't in it is left to the server's lookup.
 */
export const unitQuantityCheck = (units: UnitInfo[]) => (data: { unit: string; quantity?: number; minQuantity?: number }, ctx: z.RefinementCtx) => {
	const unit = findUnit(units, data.unit);
	if (!unit) return;
	if (data.quantity !== undefined && !isValidQtyForUnit(data.quantity, unit)) {
		ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["quantity"], message: INVENTORY_ITEM_MESSAGES.quantityWhole });
	}
	if (data.minQuantity !== undefined && !isValidQtyForUnit(data.minQuantity, unit)) {
		ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["minQuantity"], message: INVENTORY_ITEM_MESSAGES.minQuantityWhole });
	}
};

/** New-item schema for the given list of units (built-ins are always known). */
export const inventoryItemSchemaFor = (units: UnitInfo[]) => z.object(inventoryItemFields).superRefine(unitQuantityCheck(units));

export const INVENTORY_IMAGE_TYPES = ["image/jpeg", "image/png", "image/jpg"];
export const MAX_INVENTORY_IMAGE_BYTES = 5 * 1024 * 1024;

// Editing an existing item: every descriptive field, but NOT the quantity. Stock only changes through
// restocks, request approvals, purchase-order deliveries and "Adjust stock" (lib/stock-adjustment.ts),
// so every change leaves a transaction with who/when/why.
const { quantity: _quantityNotEditable, ...editableFields } = inventoryItemFields;
export const inventoryEditFields = editableFields;

export const inventoryEditSchemaFor = (units: UnitInfo[]) => z.object(inventoryEditFields).superRefine(unitQuantityCheck(units));
