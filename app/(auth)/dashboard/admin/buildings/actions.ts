// components/buildings/actions.ts
"use server";

import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { randomUUID } from "crypto";
import { z } from "zod";
import { requireRole } from "@/lib/authz";
import { logActivity } from "@/lib/activity-log";

/** Collapse inner whitespace and ignore case so "Al  Barsha " and "AL BARSHA" count as the same name. */
const nameKey = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/** Add a building. Refuses a name another building (active or not) already has, ignoring case and extra spaces. */
export async function createBuilding(formData: FormData): Promise<{ success: boolean; message: string }> {
	const admin = await requireRole(["ADMIN"]);
	if (!admin) return { success: false, message: "Only admins can manage buildings." };
	const buildingName = String(formData.get("buildingName") || "").trim().replace(/\s+/g, " ");
	const emirate = String(formData.get("emirate") || "").trim();

	if (!buildingName) return { success: false, message: "Building name is required." };
	if (buildingName.length > 120) return { success: false, message: "Building name is too long." };
	if (!emirate) return { success: false, message: "Emirate is required." };

	// The duplicate check and the insert run under one lock, so two admins adding the same name at the same moment cannot both pass
	// the check (there is no unique index on the name: one existing pair of buildings already shares a name).
	const id = Number(randomUUID().replace(/\D/g, "").slice(0, 8));
	const created = await prisma.$transaction(async (tx) => {
		await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('building-name'), 0)`;
		const all = await tx.buildings.findMany({ select: { buildingName: true } });
		if (all.some((b) => nameKey(b.buildingName) === nameKey(buildingName))) return false;
		await tx.buildings.create({ data: { id, buildingName, emirate } });
		return true;
	});
	if (!created) return { success: false, message: "A building with this name already exists." };

	await logActivity({
		actorId: admin.id,
		action: "BUILDING_CREATE",
		entityType: "Buildings",
		entityId: id,
		details: `${admin.name} added building "${buildingName}" (${emirate})`,
	});

	revalidatePath("/dashboard/admin/buildings");
	return { success: true, message: "Building added." };
}

/**
 * Buildings are deactivated, never deleted: complaints and inventory requests point to them by id
 * (the foreign key refuses a delete). An inactive building no longer appears on the complaint forms or the inventory
 * request form, but stays in history, filters and reports. It can be reactivated any time.
 */
export async function setBuildingActive(id: number, isActive: boolean): Promise<{ success: boolean; message: string }> {
	const admin = await requireRole(["ADMIN"]);
	if (!admin) return { success: false, message: "Only admins can manage buildings." };
	if (!Number.isInteger(id)) return { success: false, message: "Building not found." };

	const updated = await prisma.buildings.updateMany({ where: { id }, data: { isActive } });
	if (updated.count !== 1) return { success: false, message: "Building not found." };

	const building = await prisma.buildings.findUnique({ where: { id }, select: { buildingName: true } });
	await logActivity({
		actorId: admin.id,
		action: isActive ? "BUILDING_REACTIVATE" : "BUILDING_DEACTIVATE",
		entityType: "Buildings",
		entityId: id,
		details: `${admin.name} ${isActive ? "reactivated" : "deactivated"} building "${building?.buildingName ?? id}"`,
	});

	revalidatePath("/dashboard/admin/buildings");
	revalidatePath("/complain");
	revalidatePath("/private-complain");
	revalidatePath("/dashboard/employee/inventory/request");
	return { success: true, message: isActive ? "Building reactivated." : "Building deactivated." };
}

const renameSchema = z.object({
	id: z.number().int(),
	buildingName: z.string().trim().min(1, "Building name is required.").max(120, "Building name is too long."),
});

/**
 * Rename a building. Complaints and inventory requests point to the building by id and show its
 * CURRENT name, so they all follow the rename. Their stored text copy (the name when they were
 * filed) is not rewritten; it is only read for old rows not linked yet (see lib/building-link-server.ts),
 * which keep showing the old name until scripts/backfill-building-links.ts links them.
 */
export async function renameBuilding(input: { id: number; buildingName: string }): Promise<{ success: boolean; message: string }> {
	const admin = await requireRole(["ADMIN"]);
	if (!admin) return { success: false, message: "Only admins can manage buildings." };

	const parsed = renameSchema.safeParse(input);
	if (!parsed.success) return { success: false, message: parsed.error.issues[0]?.message ?? "Invalid building name." };
	const { id } = parsed.data;
	const newName = parsed.data.buildingName.replace(/\s+/g, " ");

	const current = await prisma.buildings.findUnique({ where: { id }, select: { buildingName: true } });
	if (!current) return { success: false, message: "Building not found." };
	if (current.buildingName === newName) return { success: false, message: "The name has not changed." };

	// Same lock as createBuilding: the name check and the write cannot interleave with another create / rename. The write is also
	// conditional on the old name, so two admins editing one building at once can't silently overwrite each other.
	const outcome = await prisma.$transaction(async (tx) => {
		await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('building-name'), 0)`;
		const others = await tx.buildings.findMany({ where: { id: { not: id } }, select: { buildingName: true } });
		if (others.some((b) => nameKey(b.buildingName) === nameKey(newName))) return "taken" as const;
		const updated = await tx.buildings.updateMany({ where: { id, buildingName: current.buildingName }, data: { buildingName: newName } });
		return updated.count === 1 ? ("ok" as const) : ("changed" as const);
	});
	if (outcome === "taken") return { success: false, message: "Another building already has this name." };
	if (outcome === "changed") return { success: false, message: "This building was changed by someone else. Reload and try again." };

	await logActivity({
		actorId: admin.id,
		action: "BUILDING_RENAME",
		entityType: "Buildings",
		entityId: id,
		details: `${admin.name} renamed building "${current.buildingName}" to "${newName}"`,
	});

	revalidatePath("/dashboard/admin/buildings");
	revalidatePath("/complain");
	revalidatePath("/private-complain");
	revalidatePath("/dashboard/employee/inventory/request");
	return { success: true, message: "Building renamed." };
}
