"use server";

import prisma from "@/lib/prisma";
import { capitalizeEmirate, visibleBuildingsWhere } from "@/lib/buildings-server";

// Shared type
export type Building = {
	id: number;
	buildingName: string;
	emirate: string;
};

/**
 * Get the buildings of a specific emirate (see visibleBuildingsWhere for who gets the inactive ones).
 * The emirate list itself is rendered by the server (listEmirates in lib/buildings-server.ts).
 */
export async function getBuildingsByEmirate(emirate: string): Promise<Building[]> {
	if (typeof emirate !== "string" || !emirate.trim()) return [];
	const rows = await prisma.buildings.findMany({
		where: { emirate: { equals: emirate, mode: "insensitive" }, ...(await visibleBuildingsWhere()) },
		select: { id: true, buildingName: true, emirate: true },
		orderBy: { buildingName: "asc" },
	});

	// normalize capitalization
	return rows.map((r) => ({ id: r.id, buildingName: r.buildingName, emirate: capitalizeEmirate(r.emirate) }));
}
