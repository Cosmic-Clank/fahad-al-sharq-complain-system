// Shared (client + server) helpers for suppliers and purchase orders.
//
// Flow: DRAFT (being prepared, fully editable) → ORDERED (sent to the supplier)
// → PARTIALLY_RECEIVED / RECEIVED as deliveries come in. Receiving a delivery
// adds the stock and records its cost + bill, exactly like a restock.
// CLOSED = part was delivered and the rest is not coming; CANCELLED = nothing was delivered.

import { QTY_EPSILON } from "./inventory-units";

export type PurchaseOrderStatus = "DRAFT" | "ORDERED" | "PARTIALLY_RECEIVED" | "RECEIVED" | "CLOSED" | "CANCELLED";

export const PO_STATUS_LABELS: Record<PurchaseOrderStatus, string> = {
	DRAFT: "Draft",
	ORDERED: "Ordered",
	PARTIALLY_RECEIVED: "Partly received",
	RECEIVED: "Received",
	CLOSED: "Closed",
	CANCELLED: "Cancelled",
};

/** Badge colours per status (Tailwind classes). */
export const PO_STATUS_STYLES: Record<PurchaseOrderStatus, string> = {
	DRAFT: "bg-gray-100 text-gray-700 hover:bg-gray-100",
	ORDERED: "bg-blue-100 text-blue-800 hover:bg-blue-100",
	PARTIALLY_RECEIVED: "bg-amber-100 text-amber-800 hover:bg-amber-100",
	RECEIVED: "bg-green-100 text-green-800 hover:bg-green-100",
	CLOSED: "bg-slate-200 text-slate-700 hover:bg-slate-200",
	CANCELLED: "bg-red-100 text-red-700 hover:bg-red-100",
};

/** Orders the supplier still owes goods on. */
export const OPEN_PO_STATUSES: PurchaseOrderStatus[] = ["ORDERED", "PARTIALLY_RECEIVED"];

/** List filters on the Purchase Orders page. */
export const PO_FILTERS = [
	{ value: "all", label: "All" },
	{ value: "draft", label: "Drafts" },
	{ value: "open", label: "Open" },
	{ value: "received", label: "Received" },
	{ value: "closed", label: "Closed / Cancelled" },
] as const;
export type PoFilter = (typeof PO_FILTERS)[number]["value"];

export const PO_FILTER_STATUSES: Record<PoFilter, PurchaseOrderStatus[] | null> = {
	all: null,
	draft: ["DRAFT"],
	open: OPEN_PO_STATUSES,
	received: ["RECEIVED"],
	closed: ["CLOSED", "CANCELLED"],
};

/** "PO-00012" — the number printed on the order and shown everywhere. */
export function poNumber(id: number): string {
	return `PO-${String(id).padStart(5, "0")}`;
}

/** Lines can be changed while the order is a draft, or ordered with nothing delivered yet. */
export function canEditPurchaseOrder(status: PurchaseOrderStatus): boolean {
	return status === "DRAFT" || status === "ORDERED";
}

export const MAX_PO_LINES = 50;
/** Guards against typos (an extra 000s) in prices and delivery costs. */
export const MAX_PO_UNIT_PRICE = 1_000_000;
export const MAX_PO_LINE_COST = 10_000_000;

/** Server messages (keep in sync with lib/messages-ar.ts). */
export const PO_MESSAGES = {
	notAuthorized: "Only admins and the inventory manager can manage purchase orders.",
	notFound: "Purchase order not found.",
	supplierRequired: "Please choose a supplier.",
	supplierInactive: "This supplier is deactivated. Reactivate it or choose another one.",
	itemsRequired: "Add at least one item to the order.",
	tooManyLines: "An order can have at most 50 items.",
	duplicateItem: "Each item can only appear once on an order.",
	itemMissing: "One of the items no longer exists. Please reload the page.",
	quantityInvalid: "Each quantity must be more than 0.",
	quantityWhole: "Quantity must be a whole number for this unit.",
	unitChanged: "An item's unit of measure was changed while you were saving. Reload the page and try again.",
	priceInvalid: "Each price must be 0 AED or more.",
	priceTooHigh: "That price looks too high. Please check it.",
	dateInvalid: "Invalid date.",
	created: "Purchase order created.",
	updated: "Purchase order saved.",
	cannotEdit: "This order can no longer be changed.",
	ordered: "Marked as ordered.",
	cannotOrder: "Only draft orders can be marked as ordered.",
	cannotReceive: "Deliveries can only be received on ordered orders.",
	nothingReceived: "Enter the quantity received for at least one item.",
	tooMuchReceived: "You can't receive more than is still due on an item.",
	lineItemDeleted: "This item was deleted from inventory, so it can't be received.",
	costInvalid: "Enter the cost of each item received (0 AED or more).",
	costTotalZero: "The total cost of the delivery must be more than 0 AED.",
	costTooHigh: "That cost looks too high. Please check the amount.",
	billRequired: "Please attach the bill for this delivery.",
	received: "Delivery received and stock updated.",
	receivedAll: "Delivery received — the order is complete.",
	cannotClose: "Only partly received orders can be closed.",
	closed: "Order closed.",
	cannotCancel: "Only orders with nothing delivered can be cancelled.",
	cancelled: "Order cancelled.",
	cannotDelete: "Only draft orders can be deleted.",
	deleted: "Draft deleted.",
	failed: "Something went wrong. Please try again.",
} as const;

export const SUPPLIER_MESSAGES = {
	nameRequired: "Please enter the supplier's name.",
	nameTaken: "A supplier with this name already exists.",
	emailInvalid: "Please enter a valid email address.",
	notFound: "Supplier not found.",
	created: "Supplier added.",
	updated: "Supplier saved.",
	deactivated: "Supplier deactivated.",
	reactivated: "Supplier reactivated.",
} as const;

/** Orders whose deliveries an admin may correct or void. */
export const DELIVERY_EDITABLE_STATUSES: PurchaseOrderStatus[] = ["PARTIALLY_RECEIVED", "RECEIVED", "CLOSED"];

/** Statuses an admin can still edit after the inventory manager's window (DRAFT/ORDERED) has passed. */
export const ADMIN_ONLY_EDIT_STATUSES: PurchaseOrderStatus[] = ["PARTIALLY_RECEIVED", "RECEIVED", "CLOSED", "CANCELLED"];

/**
 * The status an order should have after its lines or deliveries were corrected.
 * Nothing delivered any more: Partly received / Received go back to Ordered, Closed becomes Cancelled.
 * A Closed order stays Closed while something is still delivered (the rest is not coming).
 */
export function derivePoStatus(current: PurchaseOrderStatus, lines: { quantity: number; quantityReceived: number }[], epsilon = QTY_EPSILON): PurchaseOrderStatus {
	if (current === "DRAFT" || current === "CANCELLED") return current;
	const received = lines.reduce((s, l) => s + l.quantityReceived, 0);
	if (received <= epsilon) return current === "CLOSED" ? "CANCELLED" : "ORDERED";
	if (current === "CLOSED") return "CLOSED";
	return lines.every((l) => l.quantityReceived >= l.quantity - epsilon) ? "RECEIVED" : "PARTIALLY_RECEIVED";
}
