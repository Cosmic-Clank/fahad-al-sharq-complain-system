// Guards for switching an item to a unit that doesn't allow decimals, or a custom unit to "no decimals":
// every quantity that is still live (stock, technicians' stock, pending requests and returns, open
// purchase-order lines, the minimum) must already be a whole number, or the change is refused.
// Past transactions are history and are not checked; they just print in the item's current unit.
import type { Prisma } from "@/app/generated/prisma";
import { QTY_EPSILON } from "./inventory-units";

type Db = Pick<Prisma.TransactionClient, "inventory" | "employeeInventory" | "inventoryRequest" | "inventoryReturnItem" | "purchaseOrderItem">;

const OPEN_PO_STATUSES = ["DRAFT", "ORDERED", "PARTIALLY_RECEIVED"] as const;

// With the usual tolerance: a float leftover such as 2.9999999 or 1e-16 is a whole number, not a part quantity
const isFractional = (q: number | null | undefined) => q !== null && q !== undefined && Math.abs(q - Math.round(q)) > QTY_EPSILON;

/**
 * True if an item matching `items` (a Prisma filter on Inventory) has a live quantity with decimals.
 * `minimum: false` leaves the items' minimum stock level out (an item edit that sets a new one checks it itself).
 */
export async function hasFractionalQuantities(db: Db, items: Prisma.InventoryWhereInput, opts: { minimum?: boolean } = {}): Promise<boolean> {
	const checkMinimum = opts.minimum ?? true;
	const [stock, held, requests, returns, orders] = await Promise.all([
		db.inventory.findMany({ where: items, select: { quantity: true, minQuantity: true } }),
		db.employeeInventory.findMany({ where: { inventory: items }, select: { quantity: true } }),
		db.inventoryRequest.findMany({ where: { inventory: items, status: "PENDING" }, select: { quantity: true } }),
		db.inventoryReturnItem.findMany({ where: { inventory: items, inventoryReturn: { status: "PENDING" } }, select: { quantity: true } }),
		db.purchaseOrderItem.findMany({ where: { inventory: items, purchaseOrder: { status: { in: [...OPEN_PO_STATUSES] } } }, select: { quantity: true } }),
	]);
	return (
		stock.some((s) => isFractional(s.quantity) || (checkMinimum && isFractional(s.minQuantity))) ||
		held.some((h) => isFractional(h.quantity)) ||
		requests.some((r) => isFractional(r.quantity)) ||
		returns.some((r) => isFractional(r.quantity)) ||
		orders.some((o) => isFractional(o.quantity))
	);
}
