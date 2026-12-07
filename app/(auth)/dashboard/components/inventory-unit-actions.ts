"use server";

import { Prisma } from "@/app/generated/prisma";
import prismaClient from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/authz";
import { logActivity } from "@/lib/activity-log";
import { builtInClash, customUnitSchema, MAX_CUSTOM_UNITS, UNIT_MESSAGES as MSG, type CustomUnitInput, type CustomUnitRow } from "@/lib/inventory-unit-admin";
import { hasFractionalQuantities } from "@/lib/inventory-unit-safety";
import { lockItemsOfCustomUnit } from "@/lib/inventory-lock";

type Result = { success: boolean; message: string };

function requireInventoryAccess() {
	return requireRole(["ADMIN", "INVENTORY_MANAGER"]);
}

function revalidateUnits() {
	// Unit labels print on every inventory page of both roles and on the technician pages
	revalidatePath("/dashboard/admin/inventory", "layout");
	revalidatePath("/dashboard/inventory_manager", "layout");
	revalidatePath("/dashboard/employee", "layout");
}

const isUniqueViolation = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
const isInUse = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003";

/** The custom units with how many items / order lines use each (for the Units page). */
export async function getCustomUnits(): Promise<CustomUnitRow[]> {
	if (!(await requireInventoryAccess())) return [];
	const rows = await prismaClient.inventoryUnit.findMany({
		orderBy: { name: "asc" },
		select: { id: true, name: true, nameAr: true, shortLabel: true, shortLabelAr: true, allowsDecimals: true, isActive: true, _count: { select: { items: true, purchaseOrderItems: true } } },
	});
	return rows.map(({ _count, ...r }) => ({ ...r, items: _count.items, orderLines: _count.purchaseOrderItems }));
}

async function nameOrLabelTaken(name: string, shortLabel: string, exceptId?: number): Promise<"name" | "label" | null> {
	const clash = builtInClash(name, shortLabel);
	if (clash) return clash;
	const others = exceptId ? { id: { not: exceptId } } : {};
	if (await prismaClient.inventoryUnit.findFirst({ where: { ...others, name: { equals: name, mode: "insensitive" } }, select: { id: true } })) return "name";
	if (await prismaClient.inventoryUnit.findFirst({ where: { ...others, shortLabel: { equals: shortLabel, mode: "insensitive" } }, select: { id: true } })) return "label";
	return null;
}

const clashMessage = (clash: "name" | "label") => (clash === "name" ? MSG.nameTaken : MSG.labelTaken);

/**
 * The database refused a duplicate (two admins adding the same unit at once get past the check-then-insert):
 * look again to say whether it is the name or the short label that is taken. Falls back to the name message.
 */
async function messageForViolation(name: string, shortLabel: string, exceptId?: number): Promise<string> {
	const clash = await nameOrLabelTaken(name, shortLabel, exceptId).catch(() => null);
	return clashMessage(clash ?? "name");
}

export async function createCustomUnit(input: CustomUnitInput): Promise<Result & { id?: number }> {
	const actor = await requireInventoryAccess();
	if (!actor) return { success: false, message: MSG.notAuthorized };

	const parsed = customUnitSchema.safeParse(input);
	if (!parsed.success) return { success: false, message: parsed.error.errors[0].message };
	const data = parsed.data;

	try {
		if ((await prismaClient.inventoryUnit.count()) >= MAX_CUSTOM_UNITS) return { success: false, message: MSG.tooMany };
		const clash = await nameOrLabelTaken(data.name, data.shortLabel);
		if (clash) return { success: false, message: clashMessage(clash) };

		const created = await prismaClient.inventoryUnit.create({
			data: { name: data.name, nameAr: data.nameAr ?? null, shortLabel: data.shortLabel, shortLabelAr: data.shortLabelAr ?? null, allowsDecimals: data.allowsDecimals },
		});
		await logActivity({
			actorId: actor.id,
			action: "INVENTORY_UNIT_CREATE",
			entityType: "InventoryUnit",
			entityId: created.id,
			details: `${actor.name} added the unit "${created.name}" (${created.shortLabel}, ${created.allowsDecimals ? "decimals allowed" : "whole numbers only"})`,
		});
		revalidateUnits();
		return { success: true, message: "Unit added.", id: created.id };
	} catch (error) {
		if (isUniqueViolation(error)) return { success: false, message: await messageForViolation(data.name, data.shortLabel) };
		console.error("Error creating unit:", error);
		return { success: false, message: MSG.saveFailed };
	}
}

export async function updateCustomUnit(id: number, input: CustomUnitInput): Promise<Result> {
	const actor = await requireInventoryAccess();
	if (!actor) return { success: false, message: MSG.notAuthorized };
	if (!Number.isInteger(id) || id <= 0) return { success: false, message: MSG.notFound };

	const parsed = customUnitSchema.safeParse(input);
	if (!parsed.success) return { success: false, message: parsed.error.errors[0].message };
	const data = parsed.data;

	try {
		const before = await prismaClient.inventoryUnit.findUnique({ where: { id } });
		if (!before) return { success: false, message: MSG.notFound };
		const clash = await nameOrLabelTaken(data.name, data.shortLabel, id);
		if (clash) return { success: false, message: clashMessage(clash) };

		// Turning decimals off: nothing live may be a part quantity, checked in the same transaction as the change
		const turnsDecimalsOff = before.allowsDecimals && !data.allowsDecimals;
		const saved = await prismaClient.$transaction(async (tx) => {
			// Lock the items that use this unit first, so a write that validated its quantity against the "decimals on" unit
			// has committed (and is seen by the check) or waits for this change and is validated against the new rule
			if (turnsDecimalsOff) await lockItemsOfCustomUnit(tx, id);
			if (turnsDecimalsOff && (await hasFractionalQuantities(tx, { customUnitId: id }))) return "fractional" as const;
			await tx.inventoryUnit.update({
				where: { id },
				data: { name: data.name, nameAr: data.nameAr ?? null, shortLabel: data.shortLabel, shortLabelAr: data.shortLabelAr ?? null, allowsDecimals: data.allowsDecimals },
			});
			return true as const;
		});
		if (saved === "fractional") return { success: false, message: MSG.decimalsInUse };

		const changes: string[] = [];
		const diff = (label: string, a: string | boolean | null, b: string | boolean | null) => {
			if ((a ?? "") !== (b ?? "")) changes.push(`${label} "${a ?? ""}" → "${b ?? ""}"`);
		};
		diff("name", before.name, data.name);
		diff("Arabic name", before.nameAr, data.nameAr ?? null);
		diff("short label", before.shortLabel, data.shortLabel);
		diff("Arabic short label", before.shortLabelAr, data.shortLabelAr ?? null);
		if (before.allowsDecimals !== data.allowsDecimals) changes.push(data.allowsDecimals ? "decimals allowed" : "whole numbers only");
		await logActivity({
			actorId: actor.id,
			action: "INVENTORY_UNIT_UPDATE",
			entityType: "InventoryUnit",
			entityId: id,
			details: `${actor.name} updated the unit "${before.name}"${changes.length > 0 ? `: ${changes.join("; ")}` : " (no changes)"}`,
		});
		revalidateUnits();
		return { success: true, message: "Unit updated." };
	} catch (error) {
		if (isUniqueViolation(error)) return { success: false, message: await messageForViolation(data.name, data.shortLabel, id) };
		console.error("Error updating unit:", error);
		return { success: false, message: MSG.saveFailed };
	}
}

/** Deactivated units stay on the items that use them but can't be picked for new items or changes. */
export async function setCustomUnitActive(id: number, isActive: boolean): Promise<Result> {
	const actor = await requireInventoryAccess();
	if (!actor) return { success: false, message: MSG.notAuthorized };
	if (!Number.isInteger(id) || id <= 0) return { success: false, message: MSG.notFound };
	try {
		const unit = await prismaClient.inventoryUnit.findUnique({ where: { id }, select: { name: true, isActive: true } });
		if (!unit) return { success: false, message: MSG.notFound };
		if (unit.isActive !== isActive) {
			await prismaClient.inventoryUnit.update({ where: { id }, data: { isActive } });
			await logActivity({
				actorId: actor.id,
				action: isActive ? "INVENTORY_UNIT_ACTIVATE" : "INVENTORY_UNIT_DEACTIVATE",
				entityType: "InventoryUnit",
				entityId: id,
				details: `${actor.name} ${isActive ? "reactivated" : "deactivated"} the unit "${unit.name}"`,
			});
			revalidateUnits();
		}
		return { success: true, message: isActive ? "Unit reactivated." : "Unit deactivated." };
	} catch (error) {
		console.error("Error changing unit status:", error);
		return { success: false, message: MSG.saveFailed };
	}
}

/** Only a unit nothing uses can be deleted (the database refuses otherwise); a used one is deactivated instead. */
export async function deleteCustomUnit(id: number): Promise<Result> {
	const actor = await requireInventoryAccess();
	if (!actor) return { success: false, message: MSG.notAuthorized };
	if (!Number.isInteger(id) || id <= 0) return { success: false, message: MSG.notFound };
	try {
		const unit = await prismaClient.inventoryUnit.findUnique({ where: { id }, select: { name: true, _count: { select: { items: true, purchaseOrderItems: true } } } });
		if (!unit) return { success: false, message: MSG.notFound };
		if (unit._count.items > 0 || unit._count.purchaseOrderItems > 0) return { success: false, message: MSG.deleteInUse };
		await prismaClient.inventoryUnit.delete({ where: { id } });
		await logActivity({
			actorId: actor.id,
			action: "INVENTORY_UNIT_DELETE",
			entityType: "InventoryUnit",
			entityId: id,
			details: `${actor.name} deleted the unit "${unit.name}"`,
		});
		revalidateUnits();
		return { success: true, message: "Unit deleted." };
	} catch (error) {
		// Someone started using it between the check and the delete
		if (isInUse(error)) return { success: false, message: MSG.deleteInUse };
		console.error("Error deleting unit:", error);
		return { success: false, message: MSG.deleteFailed };
	}
}
