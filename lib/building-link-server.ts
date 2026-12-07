// Database side of the record → building link (client-safe helpers: lib/building-link.ts).
//
// "Effective building" of a complaint / inventory request, used by every filter and report:
//   1. its `buildingId` when linked;
//   2. otherwise (a row not linked yet) the building whose CURRENT name is exactly the row's text — only when exactly one
//      building has that name. This narrow fallback covers rows the previous app version keeps writing (text only) until
//      the backfill is re-run, and old rows the backfill could not link yet; it is the same exact-name match the app used
//      before the link existed, so nothing that matched before stops matching;
//   3. otherwise no building: the row is shown and grouped under its own text.
import prismaClient from "./prisma";
import type { Prisma } from "@/app/generated/prisma";
import type { BuildingKey } from "./building-link";

/** Largest id a Postgres INTEGER column holds (a bigger number in a query is an error, not "not found") */
const MAX_DB_INT = 2147483647;

export type BuildingInfo = { id: number; buildingName: string; emirate: string; isActive: boolean };

export type BuildingIndex = {
	byId: Map<number, BuildingInfo>;
	/** Exact current name → id, only for names exactly one building has */
	idByName: Map<string, number>;
};

/** Every building (active or not) — a few dozen rows. */
export async function loadBuildingIndex(): Promise<BuildingIndex> {
	const rows = await prismaClient.buildings.findMany({ select: { id: true, buildingName: true, emirate: true, isActive: true } });
	const byId = new Map(rows.map((b) => [b.id, b]));
	const count = new Map<string, number>();
	for (const b of rows) count.set(b.buildingName, (count.get(b.buildingName) ?? 0) + 1);
	const idByName = new Map(rows.filter((b) => count.get(b.buildingName) === 1).map((b) => [b.buildingName, b.id]));
	return { byId, idByName };
}

/** The building a row belongs to (see the top of this file), or null. */
export function effectiveBuildingId(row: { buildingId: number | null; buildingName: string | null }, index: BuildingIndex): number | null {
	if (row.buildingId !== null) return row.buildingId;
	if (!row.buildingName) return null;
	return index.idByName.get(row.buildingName) ?? null;
}

/** Complaints belonging to a building key ("b:<id>" / "t:<text>", see lib/building-link.ts). */
export function complaintBuildingWhere(key: BuildingKey, index: BuildingIndex): Prisma.ComplaintWhereInput {
	if (key.kind === "text") return { buildingId: null, buildingName: key.text };
	const building = index.byId.get(key.id);
	const fallbackName = building && index.idByName.get(building.buildingName) === key.id ? building.buildingName : null;
	return fallbackName === null ? { buildingId: key.id } : { OR: [{ buildingId: key.id }, { buildingId: null, buildingName: fallbackName }] };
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
