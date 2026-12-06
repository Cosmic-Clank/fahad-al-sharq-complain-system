// Shared (client + server) display helpers for the inventory transaction list and its exports.
import { formatQty, type UnitRef } from "./inventory-units";

export const TYPE_FILTERS = [
	{ value: "", label: "All" },
	{ value: "ADD", label: "Add" },
	{ value: "REMOVE", label: "Remove" },
	{ value: "REQUEST", label: "Request" },
	{ value: "ADJUST", label: "Adjustment" },
	{ value: "RETURN", label: "Return" },
	{ value: "PURCHASE_RETURN", label: "Supplier return" },
] as const;

/** Badge / cell text for a transaction type ("ADJUSTMENT", "SUPPLIER RETURN", …). */
export function typeLabel(type: string): string {
	if (type === "ADJUST") return "ADJUSTMENT";
	if (type === "PURCHASE_RETURN") return "SUPPLIER RETURN";
	return type;
}

/** "+5 pcs" for stock coming in, "-5 pcs" for stock going out; adjustments store the signed difference. */
export function signedQtyText(type: string, qty: number, unit?: UnitRef): string {
	const formatted = formatQty(qty, unit);
	if (type === "ADD" || type === "RETURN") return `+${formatted}`;
	if (type === "ADJUST") return `${qty > 0 ? "+" : qty < 0 ? "-" : ""}${formatQty(Math.abs(qty), unit)}`;
	if (type === "REMOVE" || type === "REQUEST" || type === "PURCHASE_RETURN") return `-${formatted}`;
	return formatted;
}
