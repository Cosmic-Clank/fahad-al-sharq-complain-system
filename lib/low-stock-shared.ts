// Minimum stock levels: pure helpers and messages shared by client and server
// (lib/low-stock.ts holds the server side). Keep messages in sync with lib/messages-ar.ts.
import { allowsDecimals, QTY_EPSILON , type UnitRef } from "./inventory-units";

export const LOW_STOCK_MESSAGES = {
	saved: "Minimum stock level saved.",
	removed: "Minimum stock level removed.",
	itemNotFound: "Inventory item not found.",
	failed: "Failed to save the minimum stock level. Please try again.",
	selectItems: "Select at least one item to order.",
} as const;

/** Quantity at or below the minimum (a null minimum never alerts). */
export function isLowStock(quantity: number, minQuantity: number | null | undefined): boolean {
	return minQuantity !== null && minQuantity !== undefined && quantity <= minQuantity + QTY_EPSILON;
}

/**
 * How much to order: enough to reach twice the minimum (at least one unit above it),
 * minus what is in stock and what open orders will still deliver. Pieces round up.
 */
export function suggestedReorderQty(quantity: number, minQuantity: number, onOrder: number, unit: UnitRef): number {
	const target = Math.max(2 * minQuantity, minQuantity + 1);
	const need = Math.max(0, target - quantity - onOrder);
	if (need <= QTY_EPSILON) return 0;
	return allowsDecimals(unit) ? Math.ceil(need * 100 - QTY_EPSILON) / 100 : Math.ceil(need - QTY_EPSILON);
}
