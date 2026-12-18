"use server";

import { z } from "zod";
import prismaClient from "@/lib/prisma";
import supabaseAdminClient from "@/lib/supabaseAdmin";
import { nanoid } from "nanoid";
import path from "path";
import { revalidatePath } from "next/cache";
import { CUSTOM_UNIT_SELECT, flattenUnit, isValidQtyForUnit, QTY_EPSILON, QTY_WHOLE_MESSAGE, unitLabel, UNIT_SELECT } from "@/lib/inventory-units";
import { listUnits, resolveUnitKey } from "@/lib/inventory-units-server";
import { hasFractionalQuantities } from "@/lib/inventory-unit-safety";
import { lockInventoryItems } from "@/lib/inventory-lock";

/** A rule broken inside the restock transaction: rolls it back, its message is shown to the user. */
class RestockRuleError extends Error {}
import { inventoryItemSchemaFor, inventoryEditFields, unitQuantityCheck, INVENTORY_IMAGE_TYPES, INVENTORY_ITEM_MESSAGES, MAX_INVENTORY_IMAGE_BYTES } from "@/lib/inventory-item-schema";
import { logActivity } from "@/lib/activity-log";
import { getActor, requireRole } from "@/lib/authz";
import { BILL_MESSAGES, MAX_RESTOCK_COST } from "@/lib/inventory-bill-rules";
import { removeBill, uploadBill } from "@/lib/inventory-bills";
import { computeVat, sumVat, vatModeField, vatRateField } from "@/lib/vat";
import { MULTI_RESTOCK_MESSAGES, multiRestockLinesSchema, multiRestockSavedMessage } from "@/lib/multi-restock";
import { DEFAULT_RESTOCK_NOTE, MAX_SUPPLIER_NAME, WAREHOUSE_EDIT_MESSAGES } from "@/lib/warehouse-edit";
import { checkLowStock } from "@/lib/low-stock";
import { groupPath, ITEM_GROUP_MESSAGES } from "@/lib/item-groups";

/** All groups (id, name, parent), used to check a group exists and to write readable paths into the activity log. */
async function loadGroupFlat() {
	return prismaClient.itemGroup.findMany({ select: { id: true, name: true, parentId: true, sortOrder: true } });
}

/** Uploads the item photo to the inventory-images bucket and returns its public URL. */
async function uploadInventoryImage(file: File): Promise<{ url: string } | { error: string }> {
	if (!INVENTORY_IMAGE_TYPES.includes(file.type) || file.size > MAX_INVENTORY_IMAGE_BYTES) {
		return { error: `Invalid file. Max size is 5MB, supported types are JPEG, PNG.` };
	}
	try {
		const extension = path.extname(file.name) || ".jpg";
		const uploadPath = path.posix.join("inventory-items", `${nanoid()}${extension}`);
		const { data, error } = await supabaseAdminClient.storage.from("inventory-images").upload(uploadPath, file, { upsert: false });
		if (error) {
			console.error("Supabase upload error:", error);
			return { error: `Failed to upload image. Please try again.` };
		}
		const BASE_URL = "https://koxptzqfmeasndsaecyo.supabase.co";
		return { url: `${BASE_URL}/storage/v1/object/public/inventory-images/${data.path}` };
	} catch (error) {
		console.error("Error during image upload:", error);
		return { error: `Failed to upload image. Please try again.` };
	}
}

/** The first non-empty file in the "images" field, if any. */
function uploadedImage(formData: FormData): File | null {
	const file = (formData.getAll("images") as File[]).find((f) => f && f.size > 0);
	return file ?? null;
}

export async function createInventoryItem(formData: FormData) {
	if (!(await requireRole(["ADMIN", "INVENTORY_MANAGER"]))) {
		return { success: false, message: "Unauthorized. Please log in." };
	}
	try {
		// Extract form data
		const rawData = {
			itemName: formData.get("itemName"),
			itemCode: formData.get("itemCode"),
			category: formData.get("category"),
			description: formData.get("description"),
			quantity: formData.get("quantity"),
			unit: formData.get("unit") ?? "PIECES",
			unitPrice: formData.get("unitPrice"),
			supplier: formData.get("supplier"),
			location: formData.get("location"),
			division: formData.get("division"),
			minQuantity: formData.get("minQuantity"),
			groupId: formData.get("groupId"),
		};

		// Validate data
		const validatedData = inventoryItemSchemaFor(await listUnits({ includeInactive: true })).parse(rawData);
		// A custom unit must exist and be active
		const unit = await resolveUnitKey(validatedData.unit);
		if (!unit.ok) return { success: false, message: unit.message };

		const groupId = validatedData.groupId ?? null;
		const groups = groupId !== null ? await loadGroupFlat() : [];
		if (groupId !== null && !groups.some((g) => g.id === groupId)) {
			return { success: false, message: ITEM_GROUP_MESSAGES.notFound };
		}

		// Photo is mandatory
		const file = uploadedImage(formData);
		if (!file) {
			return { success: false, message: INVENTORY_ITEM_MESSAGES.photoRequired };
		}
		const upload = await uploadInventoryImage(file);
		if ("error" in upload) {
			return { success: false, message: upload.error };
		}
		const imageUrl = upload.url;

		// Create inventory item in database
		const inventoryItem = await prismaClient.inventory.create({
			data: {
				itemName: validatedData.itemName,
				itemCode: validatedData.itemCode,
				category: validatedData.category,
				description: validatedData.description,
				quantity: validatedData.quantity,
				unit: unit.unit,
				customUnitId: unit.customUnitId,
				unitPrice: validatedData.unitPrice,
				supplier: validatedData.supplier,
				location: validatedData.location,
				imageUrl: imageUrl,
				division: validatedData.division,
				minQuantity: validatedData.minQuantity ?? null,
				groupId,
				// created together with the item, so stock never exists without its ADD record
				transactions: {
					create: { quantity: validatedData.quantity, transactionType: "ADD", notes: "Initial inventory addition" },
				},
			},
		});

		const actor = await getActor();
		await logActivity({
			actorId: actor?.id,
			action: "INVENTORY_CREATE",
			entityType: "Inventory",
			entityId: inventoryItem.id,
			details: `${actor?.name ?? "Someone"} created inventory item "${validatedData.itemName}" (${validatedData.quantity} ${unitLabel(unit.info)}${validatedData.minQuantity !== undefined ? `, minimum ${validatedData.minQuantity}` : ""}${groupId !== null ? `, group ${groupPath(groups, groupId)}` : ""})`,
		});
		await checkLowStock(inventoryItem.id);

		// Revalidate relevant paths
		revalidatePath("/dashboard/inventory_manager");
		revalidatePath("/dashboard/admin/inventory");

		return {
			success: true,
			message: "Inventory item created successfully!",
		};
	} catch (error) {
		if (error instanceof z.ZodError) {
			const fieldErrors = error.flatten().fieldErrors;
			const errorMessages = Object.entries(fieldErrors)
				.map(([field, messages]) => `${field}: ${messages?.join(", ")}`)
				.join("; ");
			return {
				success: false,
				message: `Validation error: ${errorMessages}`,
			};
		}

		console.error("Error creating inventory item:", error);
		return {
			success: false,
			message: "Failed to create inventory item. Please try again.",
		};
	}
}

const serverInventoryUpdateSchemaFor = (units: Awaited<ReturnType<typeof listUnits>>) =>
	z.object({ id: z.string({ required_error: "Item ID is required" }), ...inventoryEditFields }).superRefine(unitQuantityCheck(units));

/**
 * Edits an item's descriptive fields (name, code, category, group, unit, price, supplier, location,
 * division, minimum, description, photo). The quantity is NOT editable here, stock changes go through
 * `adjustInventoryStock` / restock / requests so that each one leaves a transaction. Any `quantity`
 * sent by an old client is ignored.
 */
export async function updateInventoryItem(formData: FormData) {
	const actor = await requireRole(["ADMIN", "INVENTORY_MANAGER"]);
	if (!actor) {
		return { success: false, message: "Unauthorized. Please log in." };
	}
	try {
		// Extract form data
		const rawData = {
			id: formData.get("id"),
			itemName: formData.get("itemName"),
			itemCode: formData.get("itemCode"),
			category: formData.get("category"),
			description: formData.get("description"),
			unit: formData.get("unit") ?? "PIECES",
			unitPrice: formData.get("unitPrice"),
			supplier: formData.get("supplier"),
			location: formData.get("location"),
			division: formData.get("division"),
			minQuantity: formData.get("minQuantity"),
			groupId: formData.get("groupId"),
		};

		// Validate data
		const validatedData = serverInventoryUpdateSchemaFor(await listUnits({ includeInactive: true })).parse(rawData);
		// Only touch the minimum when the form sent the field (blank = remove it)
		const setsMinimum = formData.has("minQuantity");
		// Same for the item group (blank = take the item out of its group)
		const setsGroup = formData.has("groupId");
		const newGroupId = validatedData.groupId ?? null;
		const groups = setsGroup && newGroupId !== null ? await loadGroupFlat() : [];
		if (setsGroup && newGroupId !== null && !groups.some((g) => g.id === newGroupId)) {
			return { success: false, message: ITEM_GROUP_MESSAGES.notFound };
		}
		const itemId = Number(validatedData.id);

		const currentItem = await prismaClient.inventory.findUnique({
			where: { id: itemId },
			include: { customUnit: { select: CUSTOM_UNIT_SELECT } },
		});

		if (!currentItem) {
			return {
				success: false,
				message: "Inventory item not found.",
			};
		}

		// A deactivated custom unit may stay on the item that already has it, but can't be picked for another
		const unit = await resolveUnitKey(validatedData.unit, { keepCustomUnitId: currentItem.customUnitId });
		if (!unit.ok) return { success: false, message: unit.message };
		const unitChanged = unit.unit !== currentItem.unit || unit.customUnitId !== currentItem.customUnitId;
		// Switching to a unit without decimals is only allowed if nothing live has decimals (checked in the transaction)
		const checksWhole = unitChanged && !unit.info.decimals;
		const keptMinimum = setsMinimum ? (validatedData.minQuantity ?? null) : currentItem.minQuantity;
		if (checksWhole && keptMinimum !== null && !isValidQtyForUnit(keptMinimum, unit.info)) {
			return { success: false, message: INVENTORY_ITEM_MESSAGES.minQuantityWhole };
		}

		// Photo is mandatory: keep the existing one, or a new one must be uploaded
		let imageUrl = currentItem.imageUrl;
		const newImage = uploadedImage(formData);
		if (newImage) {
			const upload = await uploadInventoryImage(newImage);
			if ("error" in upload) {
				return { success: false, message: upload.error };
			}
			imageUrl = upload.url;
		}
		if (!imageUrl) {
			return { success: false, message: INVENTORY_ITEM_MESSAGES.photoRequired };
		}

		const details = {
			itemName: validatedData.itemName,
			itemCode: validatedData.itemCode,
			category: validatedData.category,
			description: validatedData.description,
			unit: unit.unit,
			customUnitId: unit.customUnitId,
			unitPrice: validatedData.unitPrice,
			supplier: validatedData.supplier,
			location: validatedData.location,
			imageUrl,
			division: validatedData.division,
			...(setsMinimum ? { minQuantity: validatedData.minQuantity ?? null } : {}),
			...(setsGroup ? { groupId: newGroupId } : {}),
		};

		const saved = await prismaClient.$transaction(async (tx) => {
			// Lock the item first: a request / return / order line / restock saved at the same moment either commits before
			// the checks below (and is seen by them) or waits until this change is done and is validated against the new unit
			await lockInventoryItems(tx, [itemId]);
			if (!checksWhole) {
				await tx.inventory.update({ where: { id: itemId }, data: details });
				return true;
			}
			// Store, technicians' stock, pending requests/returns and open order lines must all be whole numbers first
			const fresh = await tx.inventory.findUnique({ where: { id: itemId }, select: { quantity: true } });
			if (!isValidQtyForUnit(fresh?.quantity ?? 0, unit.info) || (await hasFractionalQuantities(tx, { id: itemId }, { minimum: false }))) {
				return "fractional" as const;
			}
			// Written only while the store quantity is still the one just checked
			const updated = await tx.inventory.updateMany({ where: { id: itemId, quantity: fresh?.quantity }, data: details });
			return updated.count === 1;
		});
		if (saved === "fractional") {
			return { success: false, message: "This item has part quantities (decimals) in stock, with technicians, in pending requests or returns, or on open orders. It can't be switched to a unit that doesn't allow decimals." };
		}
		if (!saved) {
			return { success: false, message: "The stock changed since you opened this item. Reload the page and try again." };
		}

		// What changed, for the activity log (old → new; the description and photo are only flagged)
		const changes: string[] = [];
		const diff = (label: string, before: string | number | null | undefined, after: string | number | null | undefined) => {
			if ((before ?? "") !== (after ?? "")) changes.push(`${label} "${before ?? ""}" → "${after ?? ""}"`);
		};
		diff("name", currentItem.itemName, validatedData.itemName);
		diff("code", currentItem.itemCode, validatedData.itemCode);
		diff("category", currentItem.category, validatedData.category);
		diff("unit", unitLabel(currentItem), unitLabel(unit.info));
		diff("unit price", currentItem.unitPrice, validatedData.unitPrice);
		diff("supplier", currentItem.supplier, validatedData.supplier);
		diff("location", currentItem.location, validatedData.location);
		diff("division", currentItem.division, validatedData.division);
		if ((currentItem.description ?? "") !== validatedData.description) changes.push("description changed");
		if (imageUrl !== currentItem.imageUrl) changes.push("photo replaced");
		const newMin = validatedData.minQuantity ?? null;
		const minChanged = setsMinimum && (newMin === null ? currentItem.minQuantity !== null : currentItem.minQuantity === null || Math.abs(currentItem.minQuantity - newMin) > QTY_EPSILON);
		if (minChanged) changes.push(newMin === null ? "minimum removed" : `minimum ${currentItem.minQuantity ?? "none"} → ${newMin}`);
		if (setsGroup && newGroupId !== currentItem.groupId) {
			const allGroups = await loadGroupFlat();
			changes.push(newGroupId === null ? "removed from its group" : `group ${currentItem.groupId !== null ? `${groupPath(allGroups, currentItem.groupId)} → ` : ""}${groupPath(allGroups, newGroupId)}`);
		}
		await logActivity({
			actorId: actor.id,
			action: "INVENTORY_UPDATE",
			entityType: "Inventory",
			entityId: itemId,
			details: `${actor.name} updated inventory item "${validatedData.itemName}"${changes.length > 0 ? `: ${changes.join("; ")}` : " (no changes)"}`,
		});

		if (minChanged || unitChanged) await checkLowStock(itemId);

		// Revalidate relevant paths
		revalidatePath("/dashboard/inventory_manager");
		revalidatePath("/dashboard/admin/inventory");

		return {
			success: true,
			message: "Inventory item updated successfully!",
		};
	} catch (error) {
		if (error instanceof z.ZodError) {
			const fieldErrors = error.flatten().fieldErrors;
			const errorMessages = Object.entries(fieldErrors)
				.map(([field, messages]) => `${field}: ${messages?.join(", ")}`)
				.join("; ");
			return {
				success: false,
				message: `Validation error: ${errorMessages}`,
			};
		}

		console.error("Error updating inventory item:", error);
		return {
			success: false,
			message: "Failed to update inventory item. Please try again.",
		};
	}
}

// Restock server action
const restockSchema = z.object({
	itemId: z.string().min(1, "Item selection is required"),
	quantityToAdd: z.coerce.number().finite().positive("Quantity must be greater than 0"),
	// Total purchase cost of this restock (AED), required, with the bill, for the restock cost report
	cost: z.preprocess(
		(v) => (v === "" || v === null || v === undefined ? undefined : v),
		z.coerce
			.number({ required_error: BILL_MESSAGES.costRequired, invalid_type_error: BILL_MESSAGES.costRequired })
			.finite()
			.positive(BILL_MESSAGES.costInvalid)
			.max(MAX_RESTOCK_COST, BILL_MESSAGES.costTooHigh)
	),
	// VAT: the cost above is read as including or excluding VAT; the server works out net / VAT / total itself
	vatRate: vatRateField,
	vatMode: vatModeField,
	notes: z.string().max(1000).optional().or(z.literal("")),
	supplierName: z.string().trim().max(120).optional().or(z.literal("")),
});

export async function restockInventoryItem(formData: FormData) {
	const actor = await requireRole(["ADMIN", "INVENTORY_MANAGER"]);
	if (!actor) {
		return { success: false, message: "Unauthorized. Please log in." };
	}
	let billPath: string | null = null;
	try {
		const rawData = {
			itemId: formData.get("itemId"),
			quantityToAdd: formData.get("quantityToAdd"),
			cost: formData.get("cost"),
			vatRate: formData.get("vatRate"),
			vatMode: formData.get("vatMode"),
			notes: formData.get("notes"),
			supplierName: formData.get("supplierName") ?? "",
		};

		const validatedData = restockSchema.parse(rawData);
		const itemId = Number(validatedData.itemId);

		// Net / VAT / total are worked out here from what was typed (never taken from the browser); `cost` is the VAT-inclusive total
		const vat = computeVat(validatedData.cost, validatedData.vatMode, validatedData.vatRate);
		if (vat.gross > MAX_RESTOCK_COST) return { success: false, message: BILL_MESSAGES.costTooHigh };
		const cost = vat.gross;

		// Get current item
		const item = await prismaClient.inventory.findUnique({
			where: { id: itemId },
			select: { itemName: true, ...UNIT_SELECT },
		});

		if (!item) {
			return {
				success: false,
				message: "Item not found",
			};
		}

		if (!isValidQtyForUnit(validatedData.quantityToAdd, item)) {
			return {
				success: false,
				message: QTY_WHOLE_MESSAGE,
			};
		}

		// The bill is mandatory: upload it before touching stock
		const bill = formData.get("bill");
		if (!(bill instanceof File) || bill.size === 0) {
			return { success: false, message: BILL_MESSAGES.billRequired };
		}
		const uploaded = await uploadBill(bill);
		if ("error" in uploaded) {
			return { success: false, message: uploaded.error === "invalid" ? BILL_MESSAGES.invalidBill : BILL_MESSAGES.billUploadFailed };
		}
		billPath = uploaded.path;

		// Update quantity. The item is locked and its unit re-read inside the transaction, so a unit change at the same
		// moment (to a whole-number unit) can't be overtaken by a part-quantity restock
		const updated = await prismaClient.$transaction(async (tx) => {
			await lockInventoryItems(tx, [itemId]);
			const fresh = await tx.inventory.findUnique({ where: { id: itemId }, select: UNIT_SELECT });
			if (!fresh) throw new RestockRuleError("Item not found");
			if (!isValidQtyForUnit(validatedData.quantityToAdd, fresh)) throw new RestockRuleError(QTY_WHOLE_MESSAGE);
			const after = await tx.inventory.update({
				where: { id: itemId },
				data: { quantity: { increment: validatedData.quantityToAdd } },
				select: { quantity: true },
			});
			await tx.inventoryTransaction.create({
				data: {
					inventoryId: itemId,
					quantity: validatedData.quantityToAdd,
					transactionType: "ADD",
					notes: validatedData.notes || "Restocked via restock form",
					cost,
					vatRate: vat.rate,
					vatAmount: vat.vat,
					billPath,
					supplierName: validatedData.supplierName || null,
					recordedByName: actor.name,
				},
			});
			return after;
		});
		billPath = null; // saved; keep the file
		const newQuantity = Number(updated.quantity.toFixed(3));

		await logActivity({
			actorId: actor.id,
			action: "INVENTORY_RESTOCK",
			entityType: "Inventory",
			entityId: itemId,
			details: `${actor.name} restocked "${item.itemName}" by ${validatedData.quantityToAdd} ${unitLabel(item)} for ${cost} AED incl. VAT (net ${vat.net} + VAT ${vat.rate}% ${vat.vat}; new total ${newQuantity})`,
		});
		await checkLowStock(itemId);

		// Revalidate paths
		revalidatePath("/dashboard/inventory_manager");
		revalidatePath("/dashboard/admin/inventory");
		revalidatePath("/dashboard/inventory_manager/restock-costs");
		revalidatePath("/dashboard/admin/inventory/restock-costs");

		return {
			success: true,
			message: `Successfully added ${validatedData.quantityToAdd} ${unitLabel(item)}. New quantity: ${newQuantity} ${unitLabel(item)}`,
		};
	} catch (error) {
		if (billPath) await removeBill(billPath);
		if (error instanceof z.ZodError) {
			const fieldErrors = error.flatten().fieldErrors;
			const errorMessages = Object.entries(fieldErrors)
				.map(([field, messages]) => `${field}: ${messages?.join(", ")}`)
				.join("; ");
			return {
				success: false,
				message: `Validation error: ${errorMessages}`,
			};
		}

		if (error instanceof RestockRuleError) return { success: false, message: error.message };
		console.error("Error restocking inventory item:", error);
		return {
			success: false,
			message: "Failed to restock item. Please try again.",
		};
	}
}

/**
 * Restocks several items bought on ONE supplier invoice: one bill file, one VAT setting, one supplier, one note.
 * Each line becomes its own ADD transaction (cost = that line's VAT-inclusive total, worked out here in fils from the amount
 * as printed with the invoice's VAT setting), all with the same `billPath` and the same moment. The bill is uploaded once,
 * then every line is checked and written in ONE transaction (all or nothing); if it fails the uploaded file is deleted.
 * FormData: lines (JSON `[{ itemId, quantity, amount }]`), vatRate, vatMode, supplierName, notes, bill.
 */
export async function restockMultipleItems(formData: FormData) {
	const actor = await requireRole(["ADMIN", "INVENTORY_MANAGER"]);
	if (!actor) {
		return { success: false, message: "Unauthorized. Please log in." };
	}

	let rawLines: unknown;
	try {
		rawLines = JSON.parse(String(formData.get("lines") ?? "[]"));
	} catch {
		return { success: false, message: MULTI_RESTOCK_MESSAGES.linesInvalid };
	}
	const parsedLines = multiRestockLinesSchema.safeParse(rawLines);
	if (!parsedLines.success) return { success: false, message: parsedLines.error.errors[0]?.message ?? MULTI_RESTOCK_MESSAGES.linesInvalid };
	const vatRate = vatRateField.safeParse(formData.get("vatRate"));
	if (!vatRate.success) return { success: false, message: vatRate.error.errors[0].message };
	const vatMode = vatModeField.safeParse(formData.get("vatMode"));
	if (!vatMode.success) return { success: false, message: vatMode.error.errors[0].message };
	const extras = z
		.object({
			notes: z.string().max(1000, "Notes are too long (1000 characters at most).").optional().or(z.literal("")),
			supplierName: z.string().trim().max(MAX_SUPPLIER_NAME, WAREHOUSE_EDIT_MESSAGES.supplierTooLong).optional().or(z.literal("")),
		})
		.safeParse({ notes: formData.get("notes") ?? "", supplierName: formData.get("supplierName") ?? "" });
	if (!extras.success) return { success: false, message: extras.error.errors[0].message };
	const notes = extras.data.notes?.trim() || DEFAULT_RESTOCK_NOTE;
	const supplierName = extras.data.supplierName || null;

	// Net / VAT / total of every line, worked out here (never taken from the browser); `cost` = the VAT-inclusive total
	const priced = parsedLines.data.map((l) => ({ ...l, vat: computeVat(l.amount, vatMode.data, vatRate.data) }));
	const invoice = sumVat(priced.map((l) => l.vat));
	if (priced.some((l) => l.vat.gross > MAX_RESTOCK_COST) || invoice.gross > MAX_RESTOCK_COST) return { success: false, message: MULTI_RESTOCK_MESSAGES.totalTooHigh };

	// Cheap checks before uploading the bill (repeated under the item locks below)
	const itemIds = priced.map((l) => l.itemId);
	const items = new Map((await prismaClient.inventory.findMany({ where: { id: { in: itemIds } }, select: { id: true, itemName: true, ...UNIT_SELECT } })).map((i) => [i.id, i]));
	for (const l of priced) {
		const item = items.get(l.itemId);
		if (!item) return { success: false, message: MULTI_RESTOCK_MESSAGES.itemMissing };
		if (!isValidQtyForUnit(l.quantity, item)) return { success: false, message: `${item.itemName}: ${QTY_WHOLE_MESSAGE}` };
	}

	// The bill is mandatory and uploaded once for the whole invoice
	const bill = formData.get("bill");
	if (!(bill instanceof File) || bill.size === 0) return { success: false, message: BILL_MESSAGES.billRequired };
	const uploaded = await uploadBill(bill);
	if ("error" in uploaded) return { success: false, message: uploaded.error === "invalid" ? BILL_MESSAGES.invalidBill : BILL_MESSAGES.billUploadFailed };
	let billPath: string | null = uploaded.path;

	try {
		const now = new Date();
		const saved = await prismaClient.$transaction(
			async (tx) => {
				// Items locked (ascending ids) and their units re-read here, so a unit switch at the same moment can't let a part quantity in
				await lockInventoryItems(tx, itemIds);
				const fresh = new Map((await tx.inventory.findMany({ where: { id: { in: itemIds } }, select: { id: true, itemName: true, ...UNIT_SELECT } })).map((i) => [i.id, i]));
				for (const l of priced) {
					const item = fresh.get(l.itemId);
					if (!item) throw new RestockRuleError(MULTI_RESTOCK_MESSAGES.itemMissing);
					if (!isValidQtyForUnit(l.quantity, item)) throw new RestockRuleError(`${item.itemName}: ${QTY_WHOLE_MESSAGE}`);
				}
				const after: { itemId: number; itemName: string; unit: string; quantity: number; cost: number; net: number; vat: number; newQuantity: number }[] = [];
				for (const l of priced) {
					const item = fresh.get(l.itemId)!;
					const updated = await tx.inventory.update({ where: { id: l.itemId }, data: { quantity: { increment: l.quantity } }, select: { quantity: true } });
					after.push({ itemId: l.itemId, itemName: item.itemName, unit: unitLabel(item), quantity: l.quantity, cost: l.vat.gross, net: l.vat.net, vat: l.vat.vat, newQuantity: Number(updated.quantity.toFixed(3)) });
				}
				await tx.inventoryTransaction.createMany({
					data: priced.map((l) => ({
						inventoryId: l.itemId,
						quantity: l.quantity,
						transactionType: "ADD" as const,
						notes,
						cost: l.vat.gross,
						vatRate: l.vat.rate,
						vatAmount: l.vat.vat,
						billPath,
						supplierName,
						recordedByName: actor.name,
						createdAt: now,
					})),
				});
				return after;
			},
			{ maxWait: 5000, timeout: 15000 }
		);
		billPath = null; // saved; keep the file

		// One log entry per item (so each item's activity shows its restock), each naming the shared invoice
		const shared = saved.length > 1 ? ` (one of ${saved.length} items on one invoice, invoice total ${invoice.gross} AED incl. VAT)` : "";
		for (const s of saved) {
			await logActivity({
				actorId: actor.id,
				action: "INVENTORY_RESTOCK",
				entityType: "Inventory",
				entityId: s.itemId,
				details: `${actor.name} restocked "${s.itemName}" by ${s.quantity} ${s.unit} for ${s.cost} AED incl. VAT (net ${s.net} + VAT ${vatRate.data}% ${s.vat}; new total ${s.newQuantity})${shared}`,
			});
		}
		await checkLowStock(itemIds);

		revalidatePath("/dashboard/inventory_manager");
		revalidatePath("/dashboard/admin/inventory");
		revalidatePath("/dashboard/inventory_manager/restock-costs");
		revalidatePath("/dashboard/admin/inventory/restock-costs");

		return { success: true, message: multiRestockSavedMessage(saved.length, invoice.gross) };
	} catch (error) {
		if (billPath) await removeBill(billPath);
		if (error instanceof RestockRuleError) return { success: false, message: error.message };
		console.error("Error restocking several items:", error);
		return { success: false, message: MULTI_RESTOCK_MESSAGES.failed };
	}
}

/** Shown when an item can't be deleted because a technician has it in a return waiting for the warehouse (also in lib/messages-ar.ts). */
const ITEM_IN_PENDING_RETURN_MESSAGE = "This item is in a return from a technician that is still waiting. Confirm or reject that return first, then delete the item.";

// Delete an inventory item (admin only). Related transactions, requests,
// employee stock and complaint usages are removed by DB cascade, and so are the lines of returns, which is why an item in a
// PENDING technician return is refused (that return would silently lose a line); finished returns are history, like the rest.
export async function deleteInventoryItem(itemId: number) {
	const admin = await requireRole(["ADMIN"]);
	if (!admin) {
		return { success: false, message: "Only admins can delete inventory items." };
	}

	try {
		const item = await prismaClient.inventory.findUnique({ where: { id: itemId }, include: { customUnit: { select: CUSTOM_UNIT_SELECT } } });
		if (!item) {
			return { success: false, message: "Item not found." };
		}

		// Checked and deleted under the item's row lock: a technician creating a return with this item at the same moment
		// either commits first (and is seen here) or waits and then finds the item gone
		const deleted = await prismaClient.$transaction(async (tx) => {
			await lockInventoryItems(tx, [itemId]);
			const pending = await tx.inventoryReturnItem.count({ where: { inventoryId: itemId, inventoryReturn: { status: "PENDING" } } });
			if (pending > 0) return false;
			await tx.inventory.delete({ where: { id: itemId } });
			return true;
		});
		if (!deleted) return { success: false, message: ITEM_IN_PENDING_RETURN_MESSAGE };

		await logActivity({
			actorId: admin.id,
			action: "INVENTORY_DELETE",
			entityType: "Inventory",
			entityId: itemId,
			details: `${admin.name} deleted inventory item "${item.itemName}" (had ${item.quantity} ${unitLabel(item)})`,
		});

		revalidatePath("/dashboard/inventory_manager");
		revalidatePath("/dashboard/admin/inventory");

		return { success: true, message: `"${item.itemName}" deleted.` };
	} catch (error) {
		console.error("Error deleting inventory item:", error);
		return { success: false, message: "Failed to delete item. Please try again." };
	}
}

// Get all inventory items for dropdown
export async function getAllInventoryItems() {
	if (!(await getActor())) return [];
	try {
		const items = await prismaClient.inventory.findMany({
			select: {
				id: true,
				itemName: true,
				itemCode: true,
				quantity: true,
				...UNIT_SELECT,
				imageUrl: true,
			},
			orderBy: {
				itemName: "asc",
			},
		});

		return items.map(flattenUnit);
	} catch (error) {
		console.error("Error fetching inventory items:", error);
		return [];
	}
}
