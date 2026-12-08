"use server";

import prisma from "@/lib/prisma";
import { requireRole } from "@/lib/authz";

// Shared type
export type Building = {
	id: number;
	buildingName: string;
	emirate: string;
};

/**
 * Which buildings the caller may list. Anyone (the public forms are open) gets the ACTIVE buildings only: the same names the forms
 * already offer. A signed-in dashboard user also gets the inactive ones, because their complaint tables and filters must still
 * reach complaints filed for a building that has since been deactivated (planned / old buildings are kept in history).
 */
async function visibleBuildingsWhere() {
	const staff = await requireRole(["ADMIN", "EMPLOYEE", "INVENTORY_MANAGER", "HR_MANAGER"]);
	return staff ? {} : { isActive: true };
}

/**
 * Get the list of unique emirates present in the Buildings table (active buildings only unless the caller is signed in to the dashboard).
 * Sorted with a small priority order (Ajman, Sharjah, Dubai) then alpha.
 */
export async function getEmirates(): Promise<string[]> {
	const rows = await prisma.buildings.findMany({
		where: await visibleBuildingsWhere(),
		select: { emirate: true },
	});

	const set = new Set<string>();
	for (const r of rows) {
		if (r.emirate) set.add(cap(r.emirate));
	}

	const priority = ["Ajman", "Sharjah", "Dubai"];
	const list = Array.from(set);
	list.sort((a, b) => {
		const ia = priority.indexOf(a);
		const ib = priority.indexOf(b);
		if (ia !== -1 && ib !== -1) return ia - ib;
		if (ia !== -1) return -1;
		if (ib !== -1) return 1;
		return a.localeCompare(b);
	});

	return list;
}

/**
 * Get the buildings of a specific emirate (see visibleBuildingsWhere for who gets the inactive ones).
 */
export async function getBuildingsByEmirate(emirate: string): Promise<Building[]> {
	if (typeof emirate !== "string" || !emirate.trim()) return [];
	const rows = await prisma.buildings.findMany({
		where: { emirate: { equals: emirate, mode: "insensitive" }, ...(await visibleBuildingsWhere()) },
		select: { id: true, buildingName: true, emirate: true },
		orderBy: { buildingName: "asc" },
	});

	// normalize capitalization
	return rows.map((r) => ({ id: r.id, buildingName: r.buildingName, emirate: cap(r.emirate) }));
}

function cap(s: string) {
	if (!s) return s;
	return s.charAt(0).toUpperCase() + s.slice(1);
}
