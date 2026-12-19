import prisma from "@/lib/prisma";
import { unstable_noStore as noStore } from "next/cache";
import BuildingsClient from "./BuildingsClient";
import { withRole } from "@/lib/page-guard";
import { countLegacyRequestsByBuilding, loadBuildingIndex } from "@/lib/building-link-server";

async function BuildingsPage() {
	noStore(); // always fresh
	const buildings = await prisma.buildings.findMany({
		// active first, then by name
		orderBy: [{ isActive: "desc" }, { buildingName: "asc" }],
		select: { id: true, buildingName: true, emirate: true, isActive: true },
	});
	// Older complaints / requests stored only with a building's name (not linked to it by id yet): a rename would leave them
	// on the old name, so the rename dialog warns about them
	const names = buildings.map((b) => b.buildingName);
	// Old inventory requests with no stored building at all (only the storekeeper's text) are matched to their building in code (by id,
	// see lib/inventory-request-building.ts); they have no stored link either, so they are counted here too
	const [complaints, requests, legacyByBuilding] = await Promise.all([
		// (a private complaint's typed building name is not counted: it is the customer's own building, never matched by name)
		prisma.complaint.groupBy({ by: ["buildingName"], where: { buildingId: null, buildingName: { in: names }, OR: [{ isPrivate: false }, { isPrivate: null }] }, _count: true }),
		prisma.inventoryRequest.groupBy({ by: ["buildingName"], where: { buildingId: null, buildingName: { in: names } }, _count: true }),
		loadBuildingIndex().then(countLegacyRequestsByBuilding),
	]);
	const unlinked = new Map<string, number>();
	for (const r of [...complaints, ...requests]) if (r.buildingName) unlinked.set(r.buildingName, (unlinked.get(r.buildingName) ?? 0) + r._count);

	return (
		<BuildingsClient
			buildings={buildings.map((b) => ({
				id: String(b.id),
				buildingName: b.buildingName,
				emirate: b.emirate,
				isActive: b.isActive,
				unlinkedRecords: (unlinked.get(b.buildingName) ?? 0) + (legacyByBuilding.get(b.id) ?? 0),
				legacyRequests: legacyByBuilding.get(b.id) ?? 0,
			}))}
		/>
	);
}

export default withRole(["ADMIN"], BuildingsPage);
