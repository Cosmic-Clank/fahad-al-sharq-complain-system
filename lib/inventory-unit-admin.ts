// Rules and messages for managing custom units (Units page). Client-safe: shared by the form and the
// server actions so the browser and the server can never disagree.
import { z } from "zod";
import { BUILT_IN_UNITS } from "./inventory-units";

export const MAX_UNIT_NAME = 40;
export const MAX_UNIT_LABEL = 12;
export const MAX_CUSTOM_UNITS = 200;

export const UNIT_MESSAGES = {
	notAuthorized: "Unauthorized. Please log in.",
	nameRequired: "Unit name is required",
	labelRequired: "Short label is required",
	nameTaken: "A unit with this name already exists.",
	labelTaken: "A unit with this short label already exists.",
	notFound: "That unit no longer exists.",
	tooMany: "There are too many units already. Remove or reuse one first.",
	saveFailed: "Failed to save the unit. Please try again.",
	deleteFailed: "Failed to delete the unit. Please try again.",
	deleteInUse: "This unit is used by items or purchase orders, so it can't be deleted. Deactivate it instead.",
	decimalsInUse: "Some items using this unit have part quantities (decimals) in stock, with technicians, in pending requests or on open orders, so decimals can't be turned off.",
};

const text = (required: string, max: number) => z.string({ required_error: required }).trim().min(1, required).max(max, `Must be at most ${max} characters long`);
const optionalText = (max: number) =>
	z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().trim().max(max, `Must be at most ${max} characters long`).optional());

export const customUnitFields = {
	name: text(UNIT_MESSAGES.nameRequired, MAX_UNIT_NAME),
	nameAr: optionalText(MAX_UNIT_NAME),
	shortLabel: text(UNIT_MESSAGES.labelRequired, MAX_UNIT_LABEL),
	shortLabelAr: optionalText(MAX_UNIT_LABEL),
	allowsDecimals: z.boolean({ required_error: "Choose whether decimals are allowed" }),
};
export const customUnitSchema = z.object(customUnitFields);
export type CustomUnitInput = z.input<typeof customUnitSchema>;

const norm = (s: string) => s.trim().toLowerCase();

/** The built-in units a custom unit may not duplicate: name (also its plural) or short label. */
export function builtInClash(name: string, shortLabel: string): "name" | "label" | null {
	const n = norm(name);
	const l = norm(shortLabel);
	for (const u of BUILT_IN_UNITS) {
		if (n === norm(u.name) || n === `${norm(u.name)}s` || n === norm(u.nameAr)) return "name";
		if (l === norm(u.label) || l === norm(u.labelAr)) return "label";
	}
	return null;
}

/** One row of the Units page (custom units only; built-ins are listed from BUILT_IN_UNITS). */
export type CustomUnitRow = {
	id: number;
	name: string;
	nameAr: string | null;
	shortLabel: string;
	shortLabelAr: string | null;
	allowsDecimals: boolean;
	isActive: boolean;
	items: number;
	orderLines: number;
};
