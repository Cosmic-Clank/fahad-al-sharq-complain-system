"use server";

import { z } from "zod";
import prismaClient from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { lockInventoryItems } from "@/lib/inventory-lock";
import { isValidQtyForUnit, unitLabel, UNIT_SELECT, WITH_UNIT, flattenUnit, QTY_WHOLE_MESSAGE } from "@/lib/inventory-units";
import { logActivity } from "@/lib/activity-log";
import { STOCK_VALUE } from "@/lib/inventory-request-building";
import { getActor, requireRole } from "@/lib/authz";
import { findActiveBuilding } from "@/lib/building-link-server";
import { LINKED_BUILDING, withLinkedBuildingName } from "@/lib/building-link";
import { notify } from "@/lib/notifications";
import { inventoryRequestsPathForRole } from "@/lib/notification-types";
import { requestBatchSchema, type RequestBatchInput } from "@/lib/inventory-request-schema";
import { requestShortfall } from "@/lib/inventory-requests";

/** A rule broken inside the transaction: rolls it back, its message is shown to the user. */
class BatchError extends Error {}

/**
 * Create an inventory request with one or more item lines for the same building / flat.
 * One line = a plain request (as before). Two or more lines share an InventoryRequestGroup, and every
 * line is still its own InventoryRequest row (with its own copy of building, flat, technician, reason
 * and notes) so approval, stock movement and the usage report keep working per item. All lines are
 * saved together or not at all. A line may ask for MORE than is in stock (owner's decision 2026-12-17): it then waits as
 * PENDING and can only be approved whole once stock covers it. Stock is checked only at approval, atomically.
 */
export async function createInventoryRequestBatch(input: RequestBatchInput) {
	const actor = await requireRole(["EMPLOYEE"]);
	if (!actor) return { success: false, message: "Unauthorized. Please log in." };
	try {
		const data = requestBatchSchema.parse(input);
		const empId = actor.id;

		// Building must be an active one, or the stock option (no link, "" stored as the text)
		const isStock = data.buildingId === STOCK_VALUE;
		const building = isStock ? null : await findActiveBuilding({ id: data.buildingId });
		if (!isStock && !building) {
			return { success: false, message: "Please select a building (or Stock)" };
		}

		const lines = data.lines.map((l) => ({ itemId: Number(l.inventoryId), quantity: l.quantity }));
		if (lines.some((l) => !Number.isInteger(l.itemId))) return { success: false, message: "Item not found" };
		if (new Set(lines.map((l) => l.itemId)).size !== lines.length) {
			return { success: false, message: "The same item is listed more than once. Combine the quantities into one line." };
		}

		const items = await prismaClient.inventory.findMany({ where: { id: { in: lines.map((l) => l.itemId) } }, ...WITH_UNIT });
		const itemById = new Map(items.map((i) => [i.id, i]));
		for (const line of lines) {
			const item = itemById.get(line.itemId);
			if (!item) return { success: false, message: "Item not found" };
			if (!isValidQtyForUnit(line.quantity, item)) {
				return { success: false, message: QTY_WHOLE_MESSAGE };
			}
		}

		const shared = {
			employeeId: empId,
			reason: data.reason || null,
			notes: data.notes || null,
			// The link, plus the name at request time as a text snapshot ("" = stock)
			buildingId: building?.id ?? null,
			buildingName: building?.buildingName ?? "",
			location: data.location?.trim() || null,
			technicianName: data.technicianName?.trim() || null,
		};

		const created = await prismaClient.$transaction(async (tx) => {
			// Lock the items and re-check the quantities against their CURRENT unit: an item switched to a whole-number
			// unit a moment ago must not get a part-quantity request (the unit change waits for this transaction otherwise)
			await lockInventoryItems(tx, lines.map((l) => l.itemId));
			const fresh = new Map((await tx.inventory.findMany({ where: { id: { in: lines.map((l) => l.itemId) } }, ...WITH_UNIT })).map((i) => [i.id, i]));
			for (const line of lines) {
				const current = fresh.get(line.itemId);
				if (!current) throw new BatchError("Item not found");
				if (!isValidQtyForUnit(line.quantity, current)) throw new BatchError(QTY_WHOLE_MESSAGE);
			}
			const group = lines.length > 1 ? await tx.inventoryRequestGroup.create({ data: { employeeId: empId }, select: { id: true } }) : null;
			const rows = await tx.inventoryRequest.createManyAndReturn({
				data: lines.map((line) => ({ ...shared, inventoryId: line.itemId, quantity: line.quantity, groupId: group?.id ?? null })),
				select: { id: true, inventoryId: true },
			});
			// Back in the order of `lines` (items are unique per batch)
			const idByItem = new Map(rows.map((r) => [r.inventoryId, r.id]));
			const requests = lines.map((l) => ({ id: idByItem.get(l.itemId)! }));
			return { groupId: group?.id ?? null, requests };
		}, { maxWait: 5000, timeout: 15000 });

		for (const [i, line] of lines.entries()) {
			const item = itemById.get(line.itemId)!;
			await logActivity({
				actorId: empId,
				targetUserId: empId,
				action: "INVENTORY_REQUEST_CREATE",
				entityType: "InventoryRequest",
				entityId: created.requests[i].id,
				details: `${actor.name} requested ${line.quantity} ${unitLabel(item)} of "${item.itemName}"${created.groupId ? ` (request group #${created.groupId}, ${lines.length} items)` : ""}`,
			});
		}

		// One notification per submission (not per line); notify() never throws
		const where = isStock ? "Stock" : [building?.buildingName, shared.location].filter(Boolean).join(", ");
		const firstItem = itemById.get(lines[0].itemId)!;
		const shortLines = lines.filter((l) => requestShortfall(l.quantity, itemById.get(l.itemId)!.quantity) > 0).length;
		await notify({
			roles: ["ADMIN", "INVENTORY_MANAGER"],
			type: "INVENTORY_REQUEST",
			title: "New inventory request",
			message: `${actor.name} requested ${lines.length > 1 ? `${lines.length} items` : `${lines[0].quantity} ${unitLabel(firstItem)} of ${firstItem.itemName}`} for ${where}${shortLines > 0 ? ` (${shortLines} above current stock)` : ""}`,
			link: inventoryRequestsPathForRole,
		});

		revalidatePath("/dashboard/employee/inventory");
		revalidatePath("/dashboard/inventory_manager/employees/requests");
		revalidatePath("/dashboard/admin/inventory/requests");

		return {
			success: true,
			message: lines.length > 1 ? "Inventory request with several items created successfully!" : "Inventory request created successfully!",
			requestId: created.requests[0].id,
			groupId: created.groupId,
		};
	} catch (error) {
		if (error instanceof z.ZodError) {
			const first = error.issues[0];
			return { success: false, message: first ? first.message : "Please check the form and try again." };
		}

		if (error instanceof BatchError) return { success: false, message: error.message };
		console.error("Error creating inventory request:", error);
		return {
			success: false,
			message: "Failed to create inventory request. Please try again.",
		};
	}
}

/** The logged-in employee's own requests (all statuses). The parameter is ignored. */
export async function getEmployeeInventoryRequests(_employeeId?: number) {
	const actor = await getActor();
	if (!actor) return [];
	try {
		const empId = actor.id;
		const requests = await prismaClient.inventoryRequest.findMany({
			where: {
				employeeId: empId,
			},
			include: {
				inventory: WITH_UNIT,
				approver: {
					select: {
						id: true,
						fullName: true,
					},
				},
				building: LINKED_BUILDING,
			},
			orderBy: {
				createdAt: "desc",
			},
		});

		// The building's current name (the stored text only for rows not linked)
		return requests.map(withLinkedBuildingName);
	} catch (error) {
		console.error("Error fetching employee inventory requests:", error);
		return [];
	}
}

// Every inventory item for the request dropdown, also the ones with no stock left: a request may ask for more than is in
// stock and then waits for a restock (see createInventoryRequestBatch)
export async function getAvailableInventoryItems() {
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
				unitPrice: true,
			},
			orderBy: {
				itemName: "asc",
			},
		});

		return items.map(flattenUnit);
	} catch (error) {
		console.error("Error fetching available inventory items:", error);
		return [];
	}
}
