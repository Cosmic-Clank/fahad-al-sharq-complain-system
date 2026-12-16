// Building lists shared by the building server actions (public forms + dashboard filters)
// and server-rendered pages. Server only.
import prisma from "./prisma";
import { requireRole } from "./authz";

/**
 * Which buildings the caller may list. Anyone (the public forms are open) gets the ACTIVE buildings only: the same names the forms
 * already offer. A signed-in dashboard user also gets the inactive ones, because their complaint tables and filters must still
 * reach complaints filed for a building that has since been deactivated (planned / old buildings are kept in history).
 */
export async function visibleBuildingsWhere() {
	const staff = await requireRole(["ADMIN", "EMPLOYEE", "INVENTORY_MANAGER", "HR_MANAGER"]);
	return staff ? {} : { isActive: true };
}

/** "dubai" gives "Dubai" (emirates are stored as typed). */
export function capitalizeEmirate(s: string) {
	if (!s) return s;
	return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * The unique emirates present in the Buildings table (active buildings only unless the caller is signed in to the dashboard).
 * Sorted with a small priority order (Ajman, Sharjah, Dubai) then alpha.
 */
export async function listEmirates(): Promise<string[]> {
	const rows = await prisma.buildings.findMany({
		where: await visibleBuildingsWhere(),
		select: { emirate: true },
	});

	const set = new Set<string>();
	for (const r of rows) {
		if (r.emirate) set.add(capitalizeEmirate(r.emirate));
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
