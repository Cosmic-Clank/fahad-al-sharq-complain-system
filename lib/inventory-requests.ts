// Display helpers for inventory requests (shared by approvers' and employees' views).
import { STOCK_LABEL } from "./inventory-request-building";
import { QTY_EPSILON } from "./inventory-units";

const REJECTION_PREFIX = "REJECTION: ";

/**
 * A rejection reason is stored in `notes` as a "REJECTION: …" line (older rows:
 * the whole notes field). Splits it back into the employee's own notes and the reason.
 */
export function splitRejection(notes: string | null | undefined): { notes: string | null; rejection: string | null } {
	if (!notes) return { notes: null, rejection: null };
	const lines = notes.split("\n");
	const at = lines.findIndex((l) => l.startsWith(REJECTION_PREFIX));
	if (at === -1) return { notes, rejection: null };
	const own = lines.slice(0, at).join("\n").trim();
	return { notes: own || null, rejection: lines.slice(at).join("\n").slice(REJECTION_PREFIX.length).trim() || null };
}

/** "AL BASHA-1 · 210" / "Stock (no building)"; null for legacy requests without a Building field. */
export function requestBuildingLabel(request: { buildingName?: string | null; location?: string | null }): string | null {
	if (request.buildingName === null || request.buildingName === undefined) return null;
	return `${request.buildingName || STOCK_LABEL}${request.location ? ` · ${request.location}` : ""}`;
}

/**
 * How much of a requested quantity the store cannot cover right now (0 = covered). A request may ask for more than is in
 * stock: it then waits (PENDING) and can only be approved whole once a restock covers it, so approver and technician
 * views use this to show "short by X".
 */
export function requestShortfall(requested: number, inStock: number): number {
	const short = requested - inStock;
	return short > QTY_EPSILON ? short : 0;
}
