"use server";

import { z } from "zod";
import prismaClient from "@/lib/prisma";
import supabaseAdminClient from "@/lib/supabaseAdmin";
import { nanoid } from "nanoid";
import path from "path";
import { revalidatePath } from "next/cache";
import { isValidQtyForUnit, QTY_EPSILON, unitLabel } from "@/lib/inventory-units";
import { inventoryItemFields, inventoryItemSchema, pieceQuantityCheck, INVENTORY_IMAGE_TYPES, INVENTORY_ITEM_MESSAGES, MAX_INVENTORY_IMAGE_BYTES } from "@/lib/inventory-item-schema";
import { logActivity } from "@/lib/activity-log";
import { getActor, requireRole } from "@/lib/authz";
import { BILL_MESSAGES, MAX_RESTOCK_COST } from "@/lib/inventory-bill-rules";
import { removeBill, uploadBill } from "@/lib/inventory-bills";
import { round2 } from "@/lib/hr-payroll";
import { checkLowStock } from "@/lib/low-stock";
import { groupPath, ITEM_GROUP_MESSAGES } from "@/lib/item-groups";

/** All groups (id, name, parent) — used to check a group exists and to write readable paths into the activity log. */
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
		const validatedData = inventoryItemSchema.parse(rawData);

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
				unit: validatedData.unit,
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
			details: `${actor?.name ?? "Someone"} created inventory item "${validatedData.itemName}" (${validatedData.quantity} ${unitLabel(validatedData.unit)}${validatedData.minQuantity !== undefined ? `, minimum ${validatedData.minQuantity}` : ""}${groupId !== null ? `, group ${groupPath(groups, groupId)}` : ""})`,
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

const serverInventoryUpdateSchema = z
	.object({ id: z.string({ required_error: "Item ID is required" }), ...inventoryItemFields })
	.superRefine(pieceQuantityCheck);

export async function updateInventoryItem(formData: FormData) {
	if (!(await requireRole(["ADMIN", "INVENTORY_MANAGER"]))) {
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
		const validatedData = serverInventoryUpdateSchema.parse(rawData);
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

		// Get the current inventory item to check quantity change
		const currentItem = await prismaClient.inventory.findUnique({
			where: { id: itemId },
		});

		if (!currentItem) {
			return {
				success: false,
				message: "Inventory item not found.",
			};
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

		// The edit form sends the quantity it was opened with. If the admin didn't touch it, stock is
		// left alone (approvals/restocks since then must not be undone); if they changed it, it is only
		// applied while stock still matches what they saw.
		const originalRaw = formData.get("originalQuantity");
		const originalQuantity = originalRaw === null || originalRaw === "" ? null : Number(originalRaw);
		const hasOriginal = originalQuantity !== null && Number.isFinite(originalQuantity);
		const changeQuantity = !hasOriginal || Math.abs(validatedData.quantity - originalQuantity) > QTY_EPSILON;
		const baseQuantity = hasOriginal ? originalQuantity : currentItem.quantity;
		const quantityDiff = changeQuantity ? validatedData.quantity - baseQuantity : 0;

		const details = {
			itemName: validatedData.itemName,
			itemCode: validatedData.itemCode,
			category: validatedData.category,
			description: validatedData.description,
			unit: validatedData.unit,
			unitPrice: validatedData.unitPrice,
			supplier: validatedData.supplier,
			location: validatedData.location,
			imageUrl,
			division: validatedData.division,
			...(setsMinimum ? { minQuantity: validatedData.minQuantity ?? null } : {}),
			...(setsGroup ? { groupId: newGroupId } : {}),
		};

		const toPieces = validatedData.unit === "PIECES" && currentItem.unit !== "PIECES";

		const saved = await prismaClient.$transaction(async (tx) => {
			if (toPieces) {
				// Store, technicians' stock and pending requests must all be whole numbers first
				const fresh = await tx.inventory.findUnique({ where: { id: itemId }, select: { quantity: true } });
				const storeQty = changeQuantity ? validatedData.quantity : (fresh?.quantity ?? 0);
				const held = await tx.employeeInventory.findMany({ where: { inventoryId: itemId }, select: { quantity: true } });
				const pending = await tx.inventoryRequest.findMany({ where: { inventoryId: itemId, status: "PENDING" }, select: { quantity: true } });
				if ([storeQty, ...held.map((h) => h.quantity), ...pending.map((p) => p.quantity)].some((q) => !isValidQtyForUnit(q, "PIECES"))) {
					return "fractional" as const;
				}
			}
			if (!changeQuantity) {
				await tx.inventory.update({ where: { id: itemId }, data: details });
				return true;
			}
			const updated = await tx.inventory.updateMany({
				where: { id: itemId, ...(hasOriginal ? { quantity: { gte: baseQuantity - QTY_EPSILON, lte: baseQuantity + QTY_EPSILON } } : {}) },
				data: { ...details, quantity: validatedData.quantity },
			});
			if (updated.count !== 1) return false;
			if (Math.abs(quantityDiff) > QTY_EPSILON) {
				await tx.inventoryTransaction.create({
					data: {
						inventoryId: itemId,
						quantity: Math.abs(quantityDiff),
						transactionType: quantityDiff > 0 ? "ADD" : "REMOVE",
						notes: "Manual adjustment via edit",
					},
				});
			}
			return true;
		});
		if (saved === "fractional") {
			return { success: false, message: "This item has part-meter quantities in stock, with technicians or in pending requests. It can't be switched to pieces." };
		}
		if (!saved) {
			return { success: false, message: "The stock changed since you opened this item. Reload the page and try again." };
		}

		const newMin = validatedData.minQuantity ?? null;
		const minChanged = setsMinimum && (newMin === null ? currentItem.minQuantity !== null : currentItem.minQuantity === null || Math.abs(currentItem.minQuantity - newMin) > QTY_EPSILON);
		const minNote = minChanged ? (newMin === null ? " (minimum removed)" : ` (minimum ${newMin})`) : "";
		const groupChanged = setsGroup && newGroupId !== currentItem.groupId;
		const groupNote = groupChanged ? (newGroupId === null ? " (removed from its group)" : ` (group: ${groupPath(groups, newGroupId)})`) : "";
		const actor = await getActor();
		await logActivity({
			actorId: actor?.id,
			action: "INVENTORY_UPDATE",
			entityType: "Inventory",
			entityId: itemId,
			details: `${actor?.name ?? "Someone"} updated inventory item "${validatedData.itemName}"${quantityDiff !== 0 ? ` (quantity ${quantityDiff > 0 ? "+" : ""}${quantityDiff})` : ""}${minNote}${groupNote}`,
		});

		await checkLowStock(itemId);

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
	// Total purchase cost of this restock (AED) — required, with the bill, for the restock cost report
	cost: z.preprocess(
		(v) => (v === "" || v === null || v === undefined ? undefined : v),
		z.coerce
			.number({ required_error: BILL_MESSAGES.costRequired, invalid_type_error: BILL_MESSAGES.costRequired })
			.finite()
			.positive(BILL_MESSAGES.costInvalid)
			.max(MAX_RESTOCK_COST, BILL_MESSAGES.costTooHigh)
	),
	notes: z.string().max(1000).optional().or(z.literal("")),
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
			notes: formData.get("notes"),
		};

		const validatedData = restockSchema.parse(rawData);
		const itemId = Number(validatedData.itemId);

		// Get current item
		const item = await prismaClient.inventory.findUnique({
			where: { id: itemId },
			select: { itemName: true, unit: true },
		});

		if (!item) {
			return {
				success: false,
				message: "Item not found",
			};
		}

		if (!isValidQtyForUnit(validatedData.quantityToAdd, item.unit)) {
			return {
				success: false,
				message: "Quantity must be a whole number for items counted in pieces.",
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
		const cost = round2(validatedData.cost);

		// Update quantity
		const [updated] = await prismaClient.$transaction([
			prismaClient.inventory.update({
				where: { id: itemId },
				data: { quantity: { increment: validatedData.quantityToAdd } },
				select: { quantity: true },
			}),
			prismaClient.inventoryTransaction.create({
				data: {
					inventoryId: itemId,
					quantity: validatedData.quantityToAdd,
					transactionType: "ADD",
					notes: validatedData.notes || "Restocked via restock form",
					cost,
					billPath,
					recordedByName: actor.name,
				},
			}),
		]);
		billPath = null; // saved — keep the file
		const newQuantity = Number(updated.quantity.toFixed(3));

		await logActivity({
			actorId: actor.id,
			action: "INVENTORY_RESTOCK",
			entityType: "Inventory",
			entityId: itemId,
			details: `${actor.name} restocked "${item.itemName}" by ${validatedData.quantityToAdd} ${unitLabel(item.unit)} for ${cost} AED (new total ${newQuantity})`,
		});
		await checkLowStock(itemId);

		// Revalidate paths
		revalidatePath("/dashboard/inventory_manager");
		revalidatePath("/dashboard/admin/inventory");
		revalidatePath("/dashboard/inventory_manager/restock-costs");
		revalidatePath("/dashboard/admin/inventory/restock-costs");

		return {
			success: true,
			message: `Successfully added ${validatedData.quantityToAdd} ${unitLabel(item.unit)}. New quantity: ${newQuantity} ${unitLabel(item.unit)}`,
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

		console.error("Error restocking inventory item:", error);
		return {
			success: false,
			message: "Failed to restock item. Please try again.",
		};
	}
}

// Delete an inventory item (admin only). Related transactions, requests,
// employee stock and complaint usages are removed by DB cascade.
export async function deleteInventoryItem(itemId: number) {
	const admin = await requireRole(["ADMIN"]);
	if (!admin) {
		return { success: false, message: "Only admins can delete inventory items." };
	}

	try {
		const item = await prismaClient.inventory.findUnique({ where: { id: itemId } });
		if (!item) {
			return { success: false, message: "Item not found." };
		}

		await prismaClient.inventory.delete({ where: { id: itemId } });

		await logActivity({
			actorId: admin.id,
			action: "INVENTORY_DELETE",
			entityType: "Inventory",
			entityId: itemId,
			details: `${admin.name} deleted inventory item "${item.itemName}" (had ${item.quantity} ${unitLabel(item.unit)})`,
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
				unit: true,
				imageUrl: true,
			},
			orderBy: {
				itemName: "asc",
			},
		});

		return items;
	} catch (error) {
		console.error("Error fetching inventory items:", error);
		return [];
	}
}
