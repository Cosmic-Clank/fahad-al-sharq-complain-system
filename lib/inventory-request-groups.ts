// Inventory requests made together for one building/flat. In the database every item is its own
// InventoryRequest row; rows submitted together share a `groupId`. These helpers turn the flat list of
// rows into "entries" (a group, or a single-item request) for the lists, the date-filter counts and
// the technician's own view. Pure functions: usable on the server and in client components.

/** PENDING / APPROVED / REJECTED, or PARTIAL = a group with nothing pending left but both approved and rejected lines. */
export type EntryStatus = "PENDING" | "APPROVED" | "REJECTED" | "PARTIAL";

export interface RequestRowLike {
	id: number;
	status: string;
	groupId?: number | null;
	createdAt: Date | string;
}

export interface RequestEntry<T extends RequestRowLike> {
	/** Stable React key: "g12" for a group, "r34" for a single request. */
	key: string;
	groupId: number | null;
	/** Item lines, in the order they were requested (a single request has exactly one). */
	lines: T[];
	status: EntryStatus;
	/** When the request was submitted (the earliest line). */
	createdAt: Date | string;
}

/** Any pending line keeps the whole request pending; otherwise all-approved / all-rejected / PARTIAL. */
export function entryStatus(lines: { status: string }[]): EntryStatus {
	if (lines.some((l) => l.status === "PENDING")) return "PENDING";
	const approved = lines.filter((l) => l.status === "APPROVED").length;
	if (approved === lines.length) return "APPROVED";
	if (approved === 0) return "REJECTED";
	return "PARTIAL";
}

/** Rows -> entries, keeping the order of the first row of each (newest first in = newest first out). */
export function buildRequestEntries<T extends RequestRowLike>(rows: T[]): RequestEntry<T>[] {
	const entries: RequestEntry<T>[] = [];
	const byGroup = new Map<number, RequestEntry<T>>();
	for (const row of rows) {
		if (row.groupId == null) {
			entries.push({ key: `r${row.id}`, groupId: null, lines: [row], status: entryStatus([row]), createdAt: row.createdAt });
			continue;
		}
		let entry = byGroup.get(row.groupId);
		if (!entry) {
			entry = { key: `g${row.groupId}`, groupId: row.groupId, lines: [], status: "PENDING", createdAt: row.createdAt };
			byGroup.set(row.groupId, entry);
			entries.push(entry);
		}
		entry.lines.push(row);
	}
	for (const e of entries) {
		e.lines.sort((a, b) => a.id - b.id);
		e.status = entryStatus(e.lines);
		e.createdAt = new Date(Math.min(...e.lines.map((l) => new Date(l.createdAt).getTime())));
	}
	return entries;
}

export interface EntryCounts {
	/** Requests: a grouped request counts once. */
	requests: number;
	/** Item lines across those requests. */
	lines: number;
	pending: number;
	approved: number;
	rejected: number;
	partial: number;
}

export function countEntries(entries: RequestEntry<RequestRowLike>[]): EntryCounts {
	const c: EntryCounts = { requests: entries.length, lines: 0, pending: 0, approved: 0, rejected: 0, partial: 0 };
	for (const e of entries) {
		c.lines += e.lines.length;
		if (e.status === "PENDING") c.pending++;
		else if (e.status === "APPROVED") c.approved++;
		else if (e.status === "REJECTED") c.rejected++;
		else c.partial++;
	}
	return c;
}

export const STATUS_STYLE: Record<EntryStatus, string> = {
	PENDING: "bg-yellow-100 text-yellow-800",
	APPROVED: "bg-green-100 text-green-800",
	REJECTED: "bg-red-100 text-red-800",
	PARTIAL: "bg-blue-100 text-blue-800",
};
export const STATUS_LABEL: Record<EntryStatus, string> = { PENDING: "PENDING", APPROVED: "APPROVED", REJECTED: "REJECTED", PARTIAL: "PARTLY APPROVED" };
