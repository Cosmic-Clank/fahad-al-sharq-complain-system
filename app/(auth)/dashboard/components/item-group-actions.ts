"use server";

import { z } from "zod";
import { Prisma } from "@/app/generated/prisma";
import prismaClient from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/authz";
import { logActivity } from "@/lib/activity-log";
import { descendantIds, groupOptions, groupPath, ITEM_GROUP_MESSAGES as MSG, MAX_GROUP_NAME, type GroupOption, type ItemGroupRow } from "@/lib/item-groups";

type Result = { success: boolean; message: string };

const MAX_ITEMS_PER_MOVE = 500;

function requireInventoryAccess() {
	return requireRole(["ADMIN", "INVENTORY_MANAGER"]);
}

function revalidateGroups() {
	// Group names show on the All Items table, item pages and the item forms of both roles
	revalidatePath("/dashboard/admin/inventory", "layout");
	revalidatePath("/dashboard/inventory_manager", "layout");
}

const nameSchema = z
	.string({ required_error: MSG.nameRequired })
	.trim()
	.min(1, MSG.nameRequired)
	.max(MAX_GROUP_NAME, `Must be at most ${MAX_GROUP_NAME} characters long`);

const idSchema = z.number().int().positive();

/** Stored shape of a group plus how many items are directly in it. */
async function loadRows(db: Pick<typeof prismaClient, "itemGroup"> = prismaClient): Promise<ItemGroupRow[]> {
	const groups = await db.itemGroup.findMany({
		select: { id: true, name: true, parentId: true, sortOrder: true, _count: { select: { items: true } } },
	});
	return groups.map((g) => ({ id: g.id, name: g.name, parentId: g.parentId, sortOrder: g.sortOrder, directItems: g._count.items }));
}

/** Every group with its direct item count (the page builds the tree from this). */
export async function getItemGroups(): Promise<ItemGroupRow[]> {
	if (!(await requireInventoryAccess())) return [];
	return loadRows();
}

/** Every group as a picker option (full path, in tree order) for the item forms and filters. */
export async function getItemGroupOptions(): Promise<GroupOption[]> {
	if (!(await requireInventoryAccess())) return [];
	return groupOptions(await loadRows());
}

function isUniqueViolation(error: unknown): boolean {
	return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

async function siblingNameTaken(db: Pick<typeof prismaClient, "itemGroup">, parentId: number | null, name: string, exceptId?: number): Promise<boolean> {
	const found = await db.itemGroup.findFirst({
		where: { parentId, name: { equals: name, mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) },
		select: { id: true },
	});
	return !!found;
}

export async function createItemGroup(input: { name: string; parentId: number | null }): Promise<Result & { id?: number }> {
	const actor = await requireInventoryAccess();
	if (!actor) return { success: false, message: MSG.notAuthorized };

	const name = nameSchema.safeParse(input?.name);
	if (!name.success) return { success: false, message: name.error.errors[0].message };
	const parentId = input?.parentId ?? null;
	if (parentId !== null && !idSchema.safeParse(parentId).success) return { success: false, message: MSG.parentNotFound };

	try {
		const rows = await loadRows();
		if (parentId !== null && !rows.some((r) => r.id === parentId)) return { success: false, message: MSG.parentNotFound };
		if (await siblingNameTaken(prismaClient, parentId, name.data)) return { success: false, message: MSG.nameTaken };

		// New groups go to the end of their siblings
		const siblings = rows.filter((r) => r.parentId === parentId);
		const sortOrder = siblings.length ? Math.max(...siblings.map((s) => s.sortOrder)) + 1 : 0;

		const group = await prismaClient.itemGroup.create({ data: { name: name.data, parentId, sortOrder }, select: { id: true } });
		const where = parentId === null ? "as a main group" : `under "${groupPath(rows, parentId)}"`;
		await logActivity({ actorId: actor.id, action: "ITEM_GROUP_CREATE", entityType: "ItemGroup", entityId: group.id, details: `${actor.name} created item group "${name.data}" ${where}` });
		revalidateGroups();
		return { success: true, message: MSG.created, id: group.id };
	} catch (error) {
		if (isUniqueViolation(error)) return { success: false, message: MSG.nameTaken };
		console.error("Error creating item group:", error);
		return { success: false, message: MSG.failed };
	}
}

/**
 * Renames a group and/or moves it under another parent (`parentId` null = make it a main group).
 * A group can't be moved into itself or anything below it; the check and the write run in one
 * serializable transaction so two simultaneous moves can't build a cycle between them.
 */
export async function updateItemGroup(id: number, input: { name: string; parentId: number | null }): Promise<Result> {
	const actor = await requireInventoryAccess();
	if (!actor) return { success: false, message: MSG.notAuthorized };
	if (!idSchema.safeParse(id).success) return { success: false, message: MSG.notFound };

	const name = nameSchema.safeParse(input?.name);
	if (!name.success) return { success: false, message: name.error.errors[0].message };
	const parentId = input?.parentId ?? null;
	if (parentId !== null && !idSchema.safeParse(parentId).success) return { success: false, message: MSG.parentNotFound };

	try {
		type Outcome = { error: string } | { renamed: boolean; moved: boolean; before: string; after: string };
		const outcome: Outcome = await prismaClient.$transaction(
			async (tx) => {
				const rows = await loadRows(tx);
				const current = rows.find((r) => r.id === id);
				if (!current) return { error: MSG.notFound };
				if (parentId !== null && !rows.some((r) => r.id === parentId)) return { error: MSG.parentNotFound };
				if (parentId !== null && descendantIds(rows, id).has(parentId)) return { error: MSG.cycle };

				const moved = current.parentId !== parentId;
				const renamed = current.name !== name.data;
				if (!moved && !renamed) return { renamed, moved, before: groupPath(rows, id) ?? current.name, after: groupPath(rows, id) ?? current.name };
				if (await siblingNameTaken(tx, parentId, name.data, id)) return { error: MSG.nameTaken };

				// Moving puts the group last among its new siblings
				const siblings = rows.filter((r) => r.parentId === parentId && r.id !== id);
				const sortOrder = moved ? (siblings.length ? Math.max(...siblings.map((s) => s.sortOrder)) + 1 : 0) : current.sortOrder;
				await tx.itemGroup.update({ where: { id }, data: { name: name.data, parentId, sortOrder } });

				const before = groupPath(rows, id) ?? current.name;
				const after = rows.map((r) => (r.id === id ? { ...r, name: name.data, parentId } : r));
				return { renamed, moved, before, after: groupPath(after, id) ?? name.data };
			},
			{ isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
		);

		if ("error" in outcome) return { success: false, message: outcome.error };
		if (outcome.moved || outcome.renamed) {
			await logActivity({
				actorId: actor.id,
				action: outcome.moved ? "ITEM_GROUP_MOVE" : "ITEM_GROUP_RENAME",
				entityType: "ItemGroup",
				entityId: id,
				details: `${actor.name} ${outcome.moved ? "moved/renamed" : "renamed"} item group "${outcome.before}" to "${outcome.after}"`,
			});
			revalidateGroups();
		}
		return { success: true, message: outcome.moved ? MSG.moved : MSG.updated };
	} catch (error) {
		if (isUniqueViolation(error)) return { success: false, message: MSG.nameTaken };
		console.error("Error updating item group:", error);
		return { success: false, message: MSG.failed };
	}
}

/** Moves a group one place up or down among its siblings. */
export async function reorderItemGroup(id: number, direction: "up" | "down"): Promise<Result> {
	const actor = await requireInventoryAccess();
	if (!actor) return { success: false, message: MSG.notAuthorized };
	if (!idSchema.safeParse(id).success || (direction !== "up" && direction !== "down")) return { success: false, message: MSG.notFound };

	try {
		const found = await prismaClient.$transaction(async (tx) => {
			const current = await tx.itemGroup.findUnique({ where: { id }, select: { parentId: true, name: true } });
			if (!current) return null;
			const siblings = await tx.itemGroup.findMany({ where: { parentId: current.parentId }, select: { id: true, name: true, sortOrder: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }, { id: "asc" }] });
			const index = siblings.findIndex((s) => s.id === id);
			const target = direction === "up" ? index - 1 : index + 1;
			if (index < 0 || target < 0 || target >= siblings.length) return { name: current.name, moved: false }; // already first / last
			const order = siblings.map((s) => s.id);
			[order[index], order[target]] = [order[target], order[index]];
			// renumber every sibling so equal sort orders (all 0) can't leave the swap ambiguous
			await Promise.all(order.map((groupId, position) => tx.itemGroup.update({ where: { id: groupId }, data: { sortOrder: position } })));
			return { name: current.name, moved: true };
		});
		if (!found) return { success: false, message: MSG.notFound };
		if (found.moved) {
			await logActivity({ actorId: actor.id, action: "ITEM_GROUP_REORDER", entityType: "ItemGroup", entityId: id, details: `${actor.name} moved item group "${found.name}" ${direction}` });
		}
		revalidateGroups();
		return { success: true, message: MSG.moved };
	} catch (error) {
		console.error("Error reordering item group:", error);
		return { success: false, message: MSG.failed };
	}
}

/** Deletes an empty group. A group with items or subgroups is refused — nothing is ever orphaned. */
export async function deleteItemGroup(id: number): Promise<Result> {
	const actor = await requireInventoryAccess();
	if (!actor) return { success: false, message: MSG.notAuthorized };
	if (!idSchema.safeParse(id).success) return { success: false, message: MSG.notFound };

	try {
		const rows = await loadRows();
		const group = rows.find((r) => r.id === id);
		if (!group) return { success: false, message: MSG.notFound };
		if (group.directItems > 0 || rows.some((r) => r.parentId === id)) return { success: false, message: MSG.notEmpty };

		// The database also refuses (foreign keys are RESTRICT) if something was added since the check above
		await prismaClient.itemGroup.delete({ where: { id } });
		await logActivity({ actorId: actor.id, action: "ITEM_GROUP_DELETE", entityType: "ItemGroup", entityId: id, details: `${actor.name} deleted item group "${groupPath(rows, id) ?? group.name}"` });
		revalidateGroups();
		return { success: true, message: MSG.deleted };
	} catch (error) {
		if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") return { success: false, message: MSG.notEmpty };
		if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") return { success: false, message: MSG.notFound };
		console.error("Error deleting item group:", error);
		return { success: false, message: MSG.failed };
	}
}

/** Puts several items into a group at once (`groupId` null = take them out of their group). */
export async function moveItemsToGroup(itemIds: number[], groupId: number | null): Promise<Result> {
	const actor = await requireInventoryAccess();
	if (!actor) return { success: false, message: MSG.notAuthorized };

	const ids = z.array(idSchema).safeParse(itemIds);
	if (!ids.success || ids.data.length === 0) return { success: false, message: MSG.noItemsSelected };
	const unique = [...new Set(ids.data)];
	if (unique.length > MAX_ITEMS_PER_MOVE) return { success: false, message: MSG.tooManyItems };
	if (groupId !== null && !idSchema.safeParse(groupId).success) return { success: false, message: MSG.notFound };

	try {
		const rows = await loadRows();
		if (groupId !== null && !rows.some((r) => r.id === groupId)) return { success: false, message: MSG.notFound };
		const existing = await prismaClient.inventory.count({ where: { id: { in: unique } } });
		if (existing !== unique.length) return { success: false, message: MSG.itemsMissing };

		const result = await prismaClient.inventory.updateMany({ where: { id: { in: unique } }, data: { groupId } });
		const target = groupId === null ? "no group" : `"${groupPath(rows, groupId)}"`;
		await logActivity({
			actorId: actor.id,
			action: "INVENTORY_GROUP_ASSIGN",
			entityType: "Inventory",
			entityId: unique.length === 1 ? unique[0] : null,
			details: `${actor.name} put ${result.count} item(s) in ${target} (item ids: ${unique.join(", ")})`,
		});
		revalidateGroups();
		return { success: true, message: groupId === null ? MSG.itemsUngrouped : MSG.itemsMoved };
	} catch (error) {
		console.error("Error moving items to a group:", error);
		return { success: false, message: MSG.failed };
	}
}
