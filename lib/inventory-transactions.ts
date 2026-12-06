// Shared (client + server) display helpers for the inventory transaction list and its exports.
import { formatQty } from "./inventory-units";

export const TYPE_FILTERS = [
	{ value: "", label: "All" },
	{ value: "ADD", label: "Add" },
	{ value: "REMOVE", label: "Remove" },
	{ value: "REQUEST", label: "Request" },
	{ value: "ADJUST", label: "Adjustment" },
	{ value: "RETURN", label: "Return" },
] as const;

/** "+5 pcs" for stock coming in, "-5 pcs" for stock going out; adjustments store the signed difference. */
export function signedQtyText(type: string, qty: number, unit?: string | null): string {
	const formatted = formatQty(qty, unit);
	if (type === "ADD" || type === "RETURN") return `+${formatted}`;
	if (type === "ADJUST") return `${qty > 0 ? "+" : qty < 0 ? "-" : ""}${formatQty(Math.abs(qty), unit)}`;
	if (type === "REMOVE" || type === "REQUEST") return `-${formatted}`;
	return formatted;
}
