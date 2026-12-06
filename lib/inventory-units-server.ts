// Database side of the units of measure (see lib/inventory-units.ts for the client-safe helpers).
import prismaClient from "./prisma";
import { BUILT_IN_UNITS, CUSTOM_UNIT_SELECT, customUnitInfo, parseUnitKey, type BuiltInUnit, type UnitInfo } from "./inventory-units";

/**
 * Every unit, built-ins first, then custom units by name. Deactivated custom units are left out unless
 * `includeInactive` (they can't be picked for new items but must still be known to resolve old ones).
 */
export async function listUnits(opts: { includeInactive?: boolean } = {}): Promise<UnitInfo[]> {
	const custom = await prismaClient.inventoryUnit.findMany({
		where: opts.includeInactive ? undefined : { isActive: true },
		select: { ...CUSTOM_UNIT_SELECT, isActive: true },
		orderBy: { name: "asc" },
	});
	return [...BUILT_IN_UNITS, ...custom.map(customUnitInfo)];
}

export type ResolvedUnitKey = { ok: true; unit: BuiltInUnit | "CUSTOM"; customUnitId: number | null; info: UnitInfo } | { ok: false; message: string };

export const UNIT_KEY_MESSAGES = {
	invalid: "Unit is required",
	notFound: "That unit no longer exists.",
	inactive: "That unit has been deactivated. Pick another unit.",
};

/**
 * Turns the unit a form submitted ("PIECES", "CUSTOM:7", …) into what is stored, checking that a custom
 * unit exists and is active — unless it is the unit the item already has (`keepCustomUnitId`), because a
 * deactivated unit stays valid on the items that use it.
 */
export async function resolveUnitKey(key: unknown, opts: { keepCustomUnitId?: number | null } = {}): Promise<ResolvedUnitKey> {
	const parsed = typeof key === "string" ? parseUnitKey(key) : null;
	if (!parsed) return { ok: false, message: UNIT_KEY_MESSAGES.invalid };
	if (parsed.unit !== "CUSTOM") {
		const info = BUILT_IN_UNITS.find((u) => u.key === parsed.unit)!;
		return { ok: true, unit: parsed.unit, customUnitId: null, info };
	}
	const row = await prismaClient.inventoryUnit.findUnique({ where: { id: parsed.customUnitId! }, select: { ...CUSTOM_UNIT_SELECT, isActive: true } });
	if (!row) return { ok: false, message: UNIT_KEY_MESSAGES.notFound };
	if (!row.isActive && opts.keepCustomUnitId !== row.id) return { ok: false, message: UNIT_KEY_MESSAGES.inactive };
	return { ok: true, unit: "CUSTOM", customUnitId: row.id, info: customUnitInfo(row) };
}
