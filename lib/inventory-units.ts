// Units of measure for inventory quantities — the single place that knows what a unit is called,
// how it is printed and whether quantities in it may have decimals. Client-safe (no database access;
// the database side is lib/inventory-units-server.ts).
//
// Two kinds of unit:
//   - built-in: a value of the Prisma `Unit` enum (PIECES, METERS, GALLON, CARTON, ROLL, BOX), defined below;
//   - custom: added by an admin on the Units page (table InventoryUnit). The item row then has
//     unit = "CUSTOM" and customUnitId pointing at it, so the row's custom unit data must be selected too.
//
// Everything that prints or validates a quantity takes a `UnitRef`, never a bare enum string for a
// custom unit. Quantities are stored as floats; units that don't allow decimals must stay whole numbers.

export type BuiltInUnit = "PIECES" | "METERS" | "GALLON" | "CARTON" | "ROLL" | "BOX";

/** Row of the InventoryUnit table, as far as printing/validating quantities needs it. */
export type CustomUnitData = {
	id: number;
	name: string;
	nameAr: string | null;
	shortLabel: string;
	shortLabelAr: string | null;
	allowsDecimals: boolean;
};

/** Prisma `select` for a custom unit; use `...UNIT_SELECT` wherever an item's unit is read. */
export const CUSTOM_UNIT_SELECT = { id: true, name: true, nameAr: true, shortLabel: true, shortLabelAr: true, allowsDecimals: true } as const;
export const UNIT_SELECT = { unit: true, customUnit: { select: CUSTOM_UNIT_SELECT } } as const;

/** A fully resolved unit: what the forms offer and what the helpers work with. */
export type UnitInfo = {
	/** "PIECES" … "BOX" for built-ins, "CUSTOM:<id>" for custom units (what forms submit) */
	key: string;
	builtIn: boolean;
	customUnitId: number | null;
	/** Full name (unit picker, settings page) */
	name: string;
	nameAr: string;
	/** Short text printed after a quantity */
	label: string;
	labelAr: string;
	/** May quantities in this unit have decimals? */
	decimals: boolean;
	/** false for a deactivated custom unit (can stay on existing items, can't be picked for new ones) */
	active: boolean;
};

/** An item row's unit as selected from the database (`unit` + its `customUnit`, null for built-ins). */
export type UnitSource = { unit: string; customUnit: CustomUnitData | null };

/**
 * Anything the helpers accept: a built-in enum value, an item row (`unit` + `customUnit`), or a resolved
 * unit. Deliberately NOT a bare `string`/Prisma `Unit`: a plain "CUSTOM" says nothing about which custom
 * unit, so passing `row.unit` alone for an item that may have a custom unit is a compile error.
 */
export type UnitRef = BuiltInUnit | UnitSource | UnitInfo | null | undefined;

// Roll: whole rolls only (a partly used roll is counted in metres by items that are bought that way).
export const BUILT_IN_UNITS: (UnitInfo & { key: BuiltInUnit })[] = [
	{ key: "PIECES", builtIn: true, customUnitId: null, name: "Piece", nameAr: "قطعة", label: "pcs", labelAr: "قطعة", decimals: false, active: true },
	{ key: "METERS", builtIn: true, customUnitId: null, name: "Meter", nameAr: "متر", label: "m", labelAr: "م", decimals: true, active: true },
	{ key: "GALLON", builtIn: true, customUnitId: null, name: "Gallon", nameAr: "جالون", label: "gal", labelAr: "جالون", decimals: true, active: true },
	{ key: "CARTON", builtIn: true, customUnitId: null, name: "Carton", nameAr: "كرتون", label: "ctn", labelAr: "كرتون", decimals: false, active: true },
	{ key: "ROLL", builtIn: true, customUnitId: null, name: "Roll", nameAr: "رول", label: "roll", labelAr: "رول", decimals: false, active: true },
	{ key: "BOX", builtIn: true, customUnitId: null, name: "Box", nameAr: "علبة", label: "box", labelAr: "علبة", decimals: false, active: true },
];

const BUILT_IN_BY_KEY = new Map<string, UnitInfo>(BUILT_IN_UNITS.map((u) => [u.key, u]));
const PIECES = BUILT_IN_BY_KEY.get("PIECES")!;

/** Stand-in when a custom unit's data wasn't selected with the row: whole numbers only, so nothing invalid slips through. */
const UNRESOLVED: UnitInfo = { key: "CUSTOM", builtIn: false, customUnitId: null, name: "Unit", nameAr: "وحدة", label: "units", labelAr: "وحدات", decimals: false, active: true };

export const CUSTOM_UNIT_KEY_PREFIX = "CUSTOM:";
/** What a form may submit as a unit: a built-in enum value or CUSTOM:<id> */
export const UNIT_KEY_PATTERN = /^(PIECES|METERS|GALLON|CARTON|ROLL|BOX|CUSTOM:[1-9][0-9]{0,9})$/;

export function customUnitInfo(unit: CustomUnitData & { isActive?: boolean }): UnitInfo {
	return {
		key: `${CUSTOM_UNIT_KEY_PREFIX}${unit.id}`,
		builtIn: false,
		customUnitId: unit.id,
		name: unit.name,
		nameAr: unit.nameAr?.trim() || unit.name,
		label: unit.shortLabel,
		labelAr: unit.shortLabelAr?.trim() || unit.shortLabel,
		decimals: unit.allowsDecimals,
		active: unit.isActive ?? true,
	};
}

/** Splits a unit key into the Prisma `unit` value and `customUnitId`; null if it isn't a valid key. */
export function parseUnitKey(key: string): { unit: BuiltInUnit | "CUSTOM"; customUnitId: number | null } | null {
	if (!UNIT_KEY_PATTERN.test(key)) return null;
	if (key.startsWith(CUSTOM_UNIT_KEY_PREFIX)) return { unit: "CUSTOM", customUnitId: Number(key.slice(CUSTOM_UNIT_KEY_PREFIX.length)) };
	return { unit: key as BuiltInUnit, customUnitId: null };
}

/** Finds a unit by key among the options the page was given (built-ins always resolve). */
export function findUnit(options: UnitInfo[], key: string | null | undefined): UnitInfo | null {
	if (!key) return null;
	return BUILT_IN_BY_KEY.get(key) ?? options.find((o) => o.key === key) ?? null;
}

export function resolveUnit(ref: UnitRef): UnitInfo {
	if (ref === null || ref === undefined) return PIECES;
	if (typeof ref === "string") return BUILT_IN_BY_KEY.get(ref) ?? UNRESOLVED;
	if ("key" in ref) return ref;
	if (ref.unit === "CUSTOM") return ref.customUnit ? customUnitInfo(ref.customUnit) : UNRESOLVED;
	return BUILT_IN_BY_KEY.get(ref.unit) ?? UNRESOLVED;
}

/**
 * Compact, serialisable form of an item's unit for props: the enum string for built-ins (so existing
 * data stays small), the row itself for a custom unit.
 */
export function unitRef(row: UnitSource): UnitRef {
	return row.unit === "CUSTOM" ? row : (row.unit as BuiltInUnit);
}

export type Lang = "en" | "ar";

/** Short text printed after quantities ("pcs", "m", "gal", …). */
export function unitLabel(ref?: UnitRef, lang: Lang = "en"): string {
	const unit = resolveUnit(ref);
	return lang === "ar" ? unit.labelAr : unit.label;
}

/** Full unit name ("Piece", "Meter", …). */
export function unitName(ref?: UnitRef, lang: Lang = "en"): string {
	const unit = resolveUnit(ref);
	return lang === "ar" ? unit.nameAr : unit.name;
}

/** Label for a unit picker: English name, plus the Arabic name when it differs. */
export function unitOptionLabel(unit: UnitInfo): string {
	return unit.nameAr && unit.nameAr !== unit.name ? `${unit.name} — ${unit.nameAr}` : unit.name;
}

export function formatQty(quantity: number, ref?: UnitRef, lang: Lang = "en"): string {
	// Trim float noise (11.999999 -> 12, 2.50 -> 2.5)
	const value = Number(quantity.toFixed(2));
	return `${value} ${unitLabel(ref, lang)}`;
}

export function allowsDecimals(ref?: UnitRef): boolean {
	return resolveUnit(ref).decimals;
}

/** Tolerance for comparing Float quantities (e.g. 0.3 - 0.1 leaves 0.19999999999999998 in the DB). */
export const QTY_EPSILON = 1e-6;

export function isValidQtyForUnit(quantity: number, ref?: UnitRef): boolean {
	return allowsDecimals(ref) || Number.isInteger(quantity);
}

export function qtyStep(ref?: UnitRef): string {
	return allowsDecimals(ref) ? "0.01" : "1";
}

/** Shown when a quantity has decimals but the unit doesn't allow them (also in lib/messages-ar.ts). */
export const QTY_WHOLE_MESSAGE = "Quantity must be a whole number for this unit.";

/**
 * For props and JSON: replaces a row's `unit` + `customUnit` pair with one `unit` (a `UnitRef`), so the
 * client components receive a single field that prints and validates correctly.
 */
export function flattenUnit<T extends UnitSource>(row: T): Omit<T, "unit" | "customUnit"> & { unit: UnitRef } {
	const { unit, customUnit, ...rest } = row;
	return { ...rest, unit: unitRef({ unit, customUnit }) };
}

/** Prisma include for a full Inventory row together with its custom unit: `inventory: WITH_UNIT`, `findMany({ ...WITH_UNIT })`. */
export const WITH_UNIT = { include: { customUnit: { select: CUSTOM_UNIT_SELECT } } } as const;
