"use server";

import { revalidatePath } from "next/cache";
import prismaClient from "@/lib/prisma";
import { requireRole } from "@/lib/authz";
import { logActivity } from "@/lib/activity-log";
import { lockInventoryItems } from "@/lib/inventory-lock";
import { formatQty, isValidQtyForUnit, QTY_EPSILON, type UnitRef, UNIT_SELECT, flattenUnit } from "@/lib/inventory-units";
import { INVENTORY_ITEM_MESSAGES, minQuantityField } from "@/lib/inventory-item-schema";
import { checkLowStock, isLowStock, openOrderQuantities, suggestedReorderQty, type OpenOrderRef } from "@/lib/low-stock";
import { LOW_STOCK_MESSAGES } from "@/lib/low-stock-shared";

function requireInventoryAccess() {
	return requireRole(["ADMIN", "INVENTORY_MANAGER"]);
}

export interface LowStockRow {
	id: number;
	itemName: string;
	itemCode: string | null;
	category: string | null;
	unit: UnitRef;
	quantity: number;
	minQuantity: number;
	/** How far below (or at) the minimum: minimum − quantity, never negative */
	shortfall: number;
	/** Still to come on open purchase orders */
	onOrder: number;
	openOrders: OpenOrderRef[];
	/** Suggested order quantity (0 = open orders already cover it) */
	suggested: number;
}

export interface MinimumRow {
	id: number;
	itemName: string;
	itemCode: string | null;
	category: string | null;
	unit: UnitRef;
	quantity: number;
	minQuantity: number | null;
}

/** Items at or below their minimum, with what is already on order. */
export async function getLowStockRows(): Promise<LowStockRow[]> {
	if (!(await requireInventoryAccess())) return [];
	const items = await prismaClient.inventory.findMany({
		where: { minQuantity: { not: null } },
		select: { id: true, itemName: true, itemCode: true, category: true, ...UNIT_SELECT, quantity: true, minQuantity: true },
		orderBy: { itemName: "asc" },
	});
	const low = items.filter((i) => isLowStock(i.quantity, i.minQuantity)).map(flattenUnit);
	const orders = await openOrderQuantities(low.map((i) => i.id));
	return low
		.map((i) => {
			const openOrders = orders.get(i.id) ?? [];
			const onOrder = openOrders.reduce((s, o) => s + o.remaining, 0);
			const minQuantity = i.minQuantity!;
			return {
				...i,
				minQuantity,
				shortfall: Math.max(0, minQuantity - i.quantity),
				onOrder,
				openOrders,
				suggested: suggestedReorderQty(i.quantity, minQuantity, onOrder, i.unit),
			};
		})
		.sort((a, b) => Number(a.suggested === 0) - Number(b.suggested === 0) || a.itemName.localeCompare(b.itemName));
}

/**
 * Purchase-order lines for the items ticked on the Low Stock page: the suggested
 * quantity (1 unit if open orders already cover it) and the item's usual price.
 */
export async function getReorderLines(itemIds: number[]): Promise<{ inventoryId: string; quantity: string; unitPrice: string }[]> {
	if (!(await requireInventoryAccess())) return [];
	const ids = [...new Set(itemIds.filter((id) => Number.isInteger(id) && id > 0))].slice(0, 50);
	if (ids.length === 0) return [];
	const items = await prismaClient.inventory.findMany({
		where: { id: { in: ids } },
		select: { id: true, ...UNIT_SELECT, quantity: true, minQuantity: true, unitPrice: true },
	});
	const orders = await openOrderQuantities(ids);
	const byId = new Map(items.map((i) => [i.id, i]));
	return ids.flatMap((id) => {
		const i = byId.get(id);
		if (!i) return [];
		const onOrder = (orders.get(id) ?? []).reduce((s, o) => s + o.remaining, 0);
		const suggested = i.minQuantity !== null ? suggestedReorderQty(i.quantity, i.minQuantity, onOrder, i) : 0;
		return [{ inventoryId: String(id), quantity: String(suggested > 0 ? suggested : 1), unitPrice: i.unitPrice !== null ? String(i.unitPrice) : "" }];
	});
}

/** Every item with its minimum (or none), for the "Set minimums" table. */
export async function getMinimumRows(): Promise<MinimumRow[]> {
	if (!(await requireInventoryAccess())) return [];
	const rows = await prismaClient.inventory.findMany({
		select: { id: true, itemName: true, itemCode: true, category: true, ...UNIT_SELECT, quantity: true, minQuantity: true },
		orderBy: { itemName: "asc" },
	});
	return rows.map(flattenUnit);
}

/** Sets (or with null, removes) an item's minimum stock level, then re-checks it. */
export async function setMinimumStock(itemId: number, value: number | null): Promise<{ success: boolean; message: string; minQuantity?: number | null }> {
	const actor = await requireInventoryAccess();
	if (!actor) return { success: false, message: "Unauthorized. Please log in." };
	if (!Number.isInteger(itemId) || itemId <= 0) return { success: false, message: LOW_STOCK_MESSAGES.itemNotFound };

	const parsed = minQuantityField.safeParse(value);
	if (!parsed.success) return { success: false, message: parsed.error.errors[0].message };
	const minQuantity = parsed.data ?? null;

	try {
		// The item row is locked and its unit read inside the transaction: a unit change at the same moment
		// (item edit / "decimals off") either happens first, so the new unit is validated, or waits for this save
		const saved = await prismaClient.$transaction(async (tx) => {
			await lockInventoryItems(tx, [itemId]);
			const found = await tx.inventory.findUnique({ where: { id: itemId }, select: { itemName: true, ...UNIT_SELECT, minQuantity: true } });
			if (!found) return { kind: "missing" as const };
			if (minQuantity !== null && !isValidQtyForUnit(minQuantity, found)) return { kind: "fraction" as const };
			const same = minQuantity === null ? found.minQuantity === null : found.minQuantity !== null && Math.abs(found.minQuantity - minQuantity) <= QTY_EPSILON;
			if (!same) await tx.inventory.update({ where: { id: itemId }, data: { minQuantity } });
			return { kind: "ok" as const, item: found, unchanged: same };
		});
		if (saved.kind === "missing") return { success: false, message: LOW_STOCK_MESSAGES.itemNotFound };
		if (saved.kind === "fraction") return { success: false, message: INVENTORY_ITEM_MESSAGES.minQuantityWhole };
		const { item, unchanged } = saved;
		if (!unchanged) {
			await logActivity({
				actorId: actor.id,
				action: "INVENTORY_MIN_STOCK",
				entityType: "Inventory",
				entityId: itemId,
				details:
					minQuantity === null
						? `${actor.name} removed the minimum stock level of "${item.itemName}"`
						: `${actor.name} set the minimum stock level of "${item.itemName}" to ${formatQty(minQuantity, item)}${item.minQuantity !== null ? ` (was ${formatQty(item.minQuantity, item)})` : ""}`,
			});
			await checkLowStock(itemId);
			revalidatePath("/dashboard/inventory_manager", "layout");
			revalidatePath("/dashboard/admin/inventory", "layout");
		}
		return { success: true, message: minQuantity === null ? LOW_STOCK_MESSAGES.removed : LOW_STOCK_MESSAGES.saved, minQuantity };
	} catch (error) {
		console.error("Error setting minimum stock level:", error);
		return { success: false, message: LOW_STOCK_MESSAGES.failed };
	}
}
