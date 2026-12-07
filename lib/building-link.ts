// Records (Complaint, InventoryRequest) point to their building by id (`buildingId` → Buildings). Their `buildingName` text is a
// snapshot taken when the record was made; it is read only for rows that are not linked yet (old rows the backfill could not
// match, or rows the previous app version wrote before the backfill was re-run). Client-safe: no database access here —
// the database side is lib/building-link-server.ts. See docs/ARCHITECTURE.md → "Buildings".

/** Select / include this as `building` wherever a record's building name is shown. */
export const LINKED_BUILDING = { select: { buildingName: true } } as const;

type LinkedRow<N> = { buildingName: N; building?: { buildingName: string } | null };

/**
 * The name to show for a record: the linked building's CURRENT name, else the stored text.
 * Keeps the text's own meaning when unlinked ("" = no building / technician stock, null = legacy request).
 */
export function linkedBuildingName<N extends string | null>(row: LinkedRow<N>): N | string {
	return row.building ? row.building.buildingName : row.buildingName;
}

/** The row with `buildingName` replaced by the name to show, and the joined `building` object dropped. */
export function withLinkedBuildingName<N extends string | null, T extends LinkedRow<N>>(row: T): Omit<T, "building"> {
	const { building, ...rest } = row;
	return { ...rest, buildingName: building ? building.buildingName : row.buildingName } as Omit<T, "building">;
}

// ── Building keys: how a building filter refers to "a building" when some rows are linked and some are only text ──
// "b:<id>"   = a building (its linked rows + unlinked rows whose text is exactly its current name, if no other building has that name)
// "t:<text>" = unlinked rows with exactly this text that match no building (e.g. buildings deleted before buildings were deactivated)

export type BuildingKey = { kind: "id"; id: number } | { kind: "text"; text: string };

export function buildingIdKey(id: number): string {
	return `b:${id}`;
}

export function buildingTextKey(text: string): string {
	return `t:${text}`;
}

/** Parses "b:<id>" / "t:<text>"; anything else (including a bare name) is null. */
export function parseBuildingKey(value: unknown): BuildingKey | null {
	if (typeof value !== "string") return null;
	if (value.startsWith("b:")) {
		const digits = value.slice(2);
		const id = /^\d{1,10}$/.test(digits) ? Number(digits) : NaN;
		// ids are Postgres INTEGERs: anything larger can't exist (and would make the query fail)
		return id > 0 && id <= 2147483647 ? { kind: "id", id } : null;
	}
	if (value.startsWith("t:")) {
		const text = value.slice(2);
		return text.trim() ? { kind: "text", text } : null;
	}
	return null;
}
