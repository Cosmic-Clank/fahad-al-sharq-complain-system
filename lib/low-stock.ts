// Server-only: minimum stock levels.
//
// Each Inventory item may have a `minQuantity`. When its quantity is at or below
// that level, admins and inventory managers get one LOW_STOCK notification (deduped
// per item); once it is back above, the notification is resolved so the next drop
// notifies again. Call `checkLowStock(ids)` after EVERY write that changes an item's
// `quantity` or `minQuantity` (approvals, restocks, PO deliveries, edits, …).
// Like notify(), it never throws.
import prismaClient from "./prisma";
import { notify, resolveNotifications } from "./notifications";
import { inventoryBaseForRole } from "./notification-types";
import { formatQty, QTY_EPSILON , UNIT_SELECT } from "./inventory-units";
import { OPEN_PO_STATUSES } from "./purchase-orders";
import { isLowStock } from "./low-stock-shared";

export { isLowStock, suggestedReorderQty } from "./low-stock-shared";

export function lowStockKey(itemId: number): string {
	return `LOW_STOCK-${itemId}`;
}

/** Notifies (once) for items that are now low, and frees the alert for items that aren't. */
export async function checkLowStock(itemIds: number | number[]): Promise<void> {
	try {
		const ids = [...new Set([itemIds].flat().filter((id) => Number.isInteger(id) && id > 0))];
		if (ids.length === 0) return;
		const items = await prismaClient.inventory.findMany({
			where: { id: { in: ids } },
			select: { id: true, itemName: true, quantity: true, minQuantity: true, ...UNIT_SELECT },
		});
		for (const item of items) {
			if (isLowStock(item.quantity, item.minQuantity)) {
				await notify({
					roles: ["ADMIN", "INVENTORY_MANAGER"],
					type: "LOW_STOCK",
					title: `Low stock: ${item.itemName}`,
					message: `${formatQty(item.quantity, item)} left (minimum ${formatQty(item.minQuantity!, item)})`,
					link: (role) => {
						const base = inventoryBaseForRole(role);
						return base ? `${base}/low-stock` : null;
					},
					dedupeKey: lowStockKey(item.id),
				});
			} else {
				await resolveNotifications(lowStockKey(item.id));
			}
		}
	} catch (error) {
		console.error("Failed to check low stock:", error);
	}
}

/** Items with a minimum set, used by the sidebar badge, the banner and the Low Stock page. */
async function itemsWithMinimum() {
	return prismaClient.inventory.findMany({
		where: { minQuantity: { not: null } },
		select: { id: true, quantity: true, minQuantity: true },
	});
}

/** Ids of the items at or below their minimum. */
export async function lowStockItemIds(): Promise<number[]> {
	try {
		return (await itemsWithMinimum()).filter((i) => isLowStock(i.quantity, i.minQuantity)).map((i) => i.id);
	} catch (error) {
		console.error("Failed to count low stock:", error);
		return [];
	}
}

/** How many items are at or below their minimum (0 on error — it's only a badge). */
export async function lowStockCount(): Promise<number> {
	return (await lowStockItemIds()).length;
}

export interface OpenOrderRef {
	id: number;
	/** Still to be delivered on this order for the item */
	remaining: number;
}

/** What open purchase orders (ordered / partly received) still owe, per item. */
export async function openOrderQuantities(itemIds: number[]): Promise<Map<number, OpenOrderRef[]>> {
	const lines = itemIds.length
		? await prismaClient.purchaseOrderItem.findMany({
				where: { inventoryId: { in: itemIds }, purchaseOrder: { status: { in: OPEN_PO_STATUSES } } },
				select: { inventoryId: true, quantity: true, quantityReceived: true, purchaseOrderId: true },
				orderBy: { purchaseOrderId: "asc" },
			})
		: [];
	const byItem = new Map<number, OpenOrderRef[]>();
	for (const l of lines) {
		const remaining = l.quantity - l.quantityReceived;
		if (l.inventoryId === null || remaining <= QTY_EPSILON) continue;
		const refs = byItem.get(l.inventoryId) ?? [];
		const same = refs.find((r) => r.id === l.purchaseOrderId);
		if (same) same.remaining += remaining;
		else refs.push({ id: l.purchaseOrderId, remaining });
		byItem.set(l.inventoryId, refs);
	}
	return byItem;
}
