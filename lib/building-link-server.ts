// Database side of the record → building link (client-safe helpers: lib/building-link.ts).
//
// "Effective building" of a complaint / inventory request, used by every filter and report:
//   1. its `buildingId` when linked;
//   2. otherwise (a row not linked yet) the building whose CURRENT name is exactly the row's text; only when exactly one
//      building has that name. This narrow fallback covers rows the previous app version keeps writing (text only) until
//      the backfill is re-run, and old rows the backfill could not link yet; it is the same exact-name match the app used
//      before the link existed, so nothing that matched before stops matching;
//   3. otherwise no building: the row is shown and grouped under its own text.
// A PRIVATE complaint's text never takes step 2: since 2026-12-19 it is the building the outside customer typed (the private form
// has no building list), so it is shown and grouped under its own text even when it happens to equal a building's name. The same
// rule is written in SQL in lib/complaints-list-server.ts and admin/customers/page.tsx. (No private complaint was unlinked with a
// name when this was added, so nothing that matched before stopped matching.)
import prismaClient from "./prisma";
import type { Prisma } from "@/app/generated/prisma";
import type { BuildingKey } from "./building-link";
import { formerNameFromRenameLog, legacyBuildingId, makeBuildingResolver, type FormerBuildingName } from "./inventory-request-building";

/** Largest id a Postgres INTEGER column holds (a bigger number in a query is an error, not "not found") */
const MAX_DB_INT = 2147483647;

export type BuildingInfo = { id: number; buildingName: string; emirate: string; isActive: boolean };

export type BuildingIndex = {
	byId: Map<number, BuildingInfo>;
	/** Exact current name → id, only for names exactly one building has */
	idByName: Map<string, number>;
};

/** Every building (active or not); a few dozen rows. */
export async function loadBuildingIndex(): Promise<BuildingIndex> {
	const rows = await prismaClient.buildings.findMany({ select: { id: true, buildingName: true, emirate: true, isActive: true } });
	const byId = new Map(rows.map((b) => [b.id, b]));
	const count = new Map<string, number>();
	for (const b of rows) count.set(b.buildingName, (count.get(b.buildingName) ?? 0) + 1);
	const idByName = new Map(rows.filter((b) => count.get(b.buildingName) === 1).map((b) => [b.buildingName, b.id]));
	return { byId, idByName };
}

/** The building a row belongs to (see the top of this file), or null. Pass a complaint's isPrivate (requests have none). */
export function effectiveBuildingId(row: { buildingId: number | null; buildingName: string | null; isPrivate?: boolean | null }, index: BuildingIndex): number | null {
	if (row.buildingId !== null) return row.buildingId;
	if (!row.buildingName || row.isPrivate === true) return null;
	return index.idByName.get(row.buildingName) ?? null;
}

/** Complaints belonging to a building key ("b:<id>" / "t:<text>", see lib/building-link.ts). */
export function complaintBuildingWhere(key: BuildingKey, index: BuildingIndex): Prisma.ComplaintWhereInput {
	// A text that is exactly one building's name: its non-private rows belong to that building ("b:<id>"), so the text key is only
	// the private complaints that typed it
	if (key.kind === "text") return index.idByName.has(key.text) ? { buildingId: null, buildingName: key.text, isPrivate: true } : { buildingId: null, buildingName: key.text };
	const building = index.byId.get(key.id);
	const fallbackName = building && index.idByName.get(building.buildingName) === key.id ? building.buildingName : null;
	// isPrivate is NULL on public complaints: compare as "false or null", never "not true" (SQL would drop the NULLs)
	return fallbackName === null
		? { buildingId: key.id }
		: { OR: [{ buildingId: key.id }, { buildingId: null, buildingName: fallbackName, OR: [{ isPrivate: false }, { isPrivate: null }] }] };
}

/**
 * The ACTIVE building a new record is for: by id (current forms), or by exact name (a public form opened before this
 * version was deployed still posts the name; refused when no or several active buildings have it). Null = not available.
 */
export async function findActiveBuilding(input: { id?: unknown; name?: unknown }): Promise<{ id: number; buildingName: string } | null> {
	const idText = typeof input.id === "string" ? input.id.trim() : typeof input.id === "number" ? String(input.id) : "";
	if (idText) {
		const id = /^\d{1,10}$/.test(idText) ? Number(idText) : NaN;
		if (!(id > 0 && id <= MAX_DB_INT)) return null;
		return prismaClient.buildings.findFirst({ where: { id, isActive: true }, select: { id: true, buildingName: true } });
	}
	const name = typeof input.name === "string" ? input.name.trim() : "";
	if (!name) return null;
	const matches = await prismaClient.buildings.findMany({ where: { buildingName: name, isActive: true }, select: { id: true, buildingName: true }, take: 2 });
	return matches.length === 1 ? matches[0] : null;
}

// ── Legacy inventory requests (only the storekeeper's text in `reason`) ──
// See lib/inventory-request-building.ts (legacyBuildingId): their building is derived in code, by id, so a rename does not split them.

/** Names buildings had before a rename, from the activity log (each rename wrote "<who> renamed building "<old>" to "<new>" against the building's id). */
export async function loadFormerBuildingNames(): Promise<FormerBuildingName[]> {
	const logs = await prismaClient.activityLog.findMany({
		where: { action: "BUILDING_RENAME", entityType: "Buildings", entityId: { not: null } },
		select: { entityId: true, details: true },
		orderBy: { id: "asc" },
	});
	const out: FormerBuildingName[] = [];
	for (const l of logs) {
		const name = formerNameFromRenameLog(l.details);
		if (name && l.entityId !== null) out.push({ buildingId: l.entityId, name });
	}
	return out;
}

/** The building each legacy request (no building id, no building name) is for, by building id → how many requests; read-only. */
export async function countLegacyRequestsByBuilding(index: BuildingIndex): Promise<Map<number, number>> {
	const [requests, former] = await Promise.all([
		prismaClient.inventoryRequest.findMany({ where: { buildingId: null, buildingName: null }, select: { reason: true }, orderBy: { id: "asc" } }),
		loadFormerBuildingNames(),
	]);
	const buildings = [...index.byId.values()];
	const resolver = makeBuildingResolver(buildings.map((b) => b.buildingName));
	const counts = new Map<number, number>();
	for (const r of requests) {
		const id = legacyBuildingId(resolver.fromReason(r.reason).building, buildings, former);
		if (id !== null) counts.set(id, (counts.get(id) ?? 0) + 1);
	}
	return counts;
}
