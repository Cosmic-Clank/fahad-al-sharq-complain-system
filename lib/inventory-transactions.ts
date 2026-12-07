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

// ─────────────── Link to the inventory request that caused a stock movement ───────────────
// `InventoryTransaction.requestId` is set when a request (or one line of a multi-item request) is approved. Rows from
// before the link existed have it null and show nothing extra — they are never matched to requests by guessing.

/** What to select on `request` when loading transactions, to show where the stock went. Read-only display data. */
export const TXN_REQUEST_SELECT = {
	id: true,
	groupId: true,
	buildingName: true,
	building: { select: { buildingName: true } },
	location: true,
	technicianName: true,
	reason: true,
	employee: { select: { fullName: true } },
	approver: { select: { fullName: true } },
} as const;

/** Plain, serialisable description of the request behind a stock movement (safe to pass to client components). */
export interface TxnRequestLink {
	id: number;
	/** Set when the request was one line of a multi-item request */
	groupId: number | null;
	/** null = a request made before buildings were recorded; "" is turned into `stockLabel` */
	building: string | null;
	flat: string | null;
	/** Who the items are for: the technician named on the request, else the employee who requested them */
	technician: string | null;
	reason: string | null;
	approvedBy: string | null;
}

type RequestRow = {
	id: number;
	groupId: number | null;
	buildingName: string | null;
	/** The linked building (its current name wins over the stored text) */
	building?: { buildingName: string } | null;
	location: string | null;
	technicianName: string | null;
	reason: string | null;
	employee: { fullName: string };
	approver: { fullName: string } | null;
};

/** Turns the joined request row into the plain object the pages and exports use (null when the transaction has no request). */
export function toTxnRequestLink(request: RequestRow | null | undefined, stockLabel: string): TxnRequestLink | null {
	if (!request) return null;
	return {
		id: request.id,
		groupId: request.groupId,
		building: request.building ? request.building.buildingName : request.buildingName === null ? null : request.buildingName === "" ? stockLabel : request.buildingName,
		flat: request.location?.trim() || null,
		technician: request.technicianName?.trim() || request.employee.fullName,
		reason: request.reason?.trim() || null,
		approvedBy: request.approver?.fullName ?? null,
	};
}

/** "Request #12" or "Request #12 (group #3)" for a request that was one of several items. */
export function requestRefText(link: Pick<TxnRequestLink, "id" | "groupId">): string {
	return `Request #${link.id}${link.groupId ? ` (group #${link.groupId})` : ""}`;
}

/** "Building · Flat 12 · For: Name · Reason: … · Approved by Name" — only the parts that exist. */
export function requestDetailText(link: TxnRequestLink): string {
	return [
		link.building,
		link.flat ? `Flat ${link.flat}` : null,
		link.technician ? `For: ${link.technician}` : null,
		link.reason ? `Reason: ${link.reason}` : null,
		link.approvedBy ? `Approved by ${link.approvedBy}` : null,
	]
		.filter(Boolean)
		.join(" · ");
}

/** Parses `?request=` (a positive whole number) — anything else means "no request filter". */
export function parseRequestFilter(raw: unknown): number | null {
	const s = Array.isArray(raw) ? raw[0] : raw;
	if (typeof s !== "string" || !/^\d{1,9}$/.test(s.trim())) return null;
	const n = Number(s.trim());
	return n > 0 ? n : null;
}
