// Allowances and monthly pay items. Client-safe (no server imports).
//
// Two kinds of money sit on top of the basic salary:
//   * RECURRING allowances that are part of the package (housing, transportation, phone, other) -> EmployeeAllowance rows,
//     counted in every month from effectiveFrom through endMonth.
//   * Payments that are one-off or change month by month (bonus, incentive, overtime) -> Bonus rows (field `kind`), counted in
//     the one month they are recorded for.
// The old single lump sum EmployeeProfile.allowances is still counted, untouched, as the "general allowance".
import { fromFils, hasAtMostTwoDecimals, toFils } from "./hr-leave-salary";

export const ALLOWANCE_TYPES = ["HOUSING", "TRANSPORTATION", "PHONE", "OTHER"] as const;
export type AllowanceTypeValue = (typeof ALLOWANCE_TYPES)[number];

export const ALLOWANCE_TYPE_LABELS: Record<AllowanceTypeValue, string> = {
	HOUSING: "Housing allowance",
	TRANSPORTATION: "Transportation allowance",
	PHONE: "Phone allowance",
	OTHER: "Other allowance",
};

export const PAY_KINDS = ["BONUS", "INCENTIVE", "OVERTIME"] as const;
export type PayKind = (typeof PAY_KINDS)[number];

export const PAY_KIND_LABELS: Record<PayKind, string> = {
	BONUS: "Bonus",
	INCENTIVE: "Incentive",
	OVERTIME: "Overtime allowance",
};

export const MAX_ALLOWANCE_AMOUNT = 10_000_000;
export const MAX_DETAILS_LENGTH = 500;
export const MAX_CUSTOM_NAME_LENGTH = 80;

export const ALLOWANCE_MESSAGES = {
	amountNumber: "The amount must be a number.",
	amountNegative: "The amount cannot be negative.",
	amountZero: "The amount must be greater than 0.",
	amountDecimals: "The amount can have at most 2 decimals (fils).",
	amountTooLarge: "The amount is too large.",
	typeInvalid: "Choose an allowance type.",
	kindInvalid: "Choose a payment type.",
	nameRequired: "A name is required for an 'Other' allowance.",
	nameNotAllowed: "A custom name is only for 'Other' allowances.",
	nameLength: `The name can be at most ${MAX_CUSTOM_NAME_LENGTH} characters.`,
	detailsLength: `The details can be at most ${MAX_DETAILS_LENGTH} characters.`,
	monthInvalid: "Choose a valid month.",
	endBeforeStart: "The last month cannot be before the first month.",
	overlap: "This employee already has an allowance of this type for overlapping months. End the old one first or change its months.",
	overlapName: "This employee already has an allowance with this name for overlapping months. End the old one first or change its months.",
} as const;

export const isMonth = (m: unknown): m is string => typeof m === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);

/** True when a recurring allowance counts in the given "YYYY-MM" payslip month. Month strings compare correctly as text. */
export function allowanceAppliesInMonth(a: { effectiveFrom: string; endMonth: string | null }, month: string): boolean {
	return a.effectiveFrom <= month && (a.endMonth === null || month <= a.endMonth);
}

/** True when two allowances' month ranges share at least one month (null end = open-ended). */
export function monthRangesOverlap(a: { effectiveFrom: string; endMonth: string | null }, b: { effectiveFrom: string; endMonth: string | null }): boolean {
	const aEndsBeforeBStarts = a.endMonth !== null && a.endMonth < b.effectiveFrom;
	const bEndsBeforeAStarts = b.endMonth !== null && b.endMonth < a.effectiveFrom;
	return !aEndsBeforeBStarts && !bEndsBeforeAStarts;
}

/** Error message for an AED amount typed by HR (strict: more than 2 decimals is refused, never rounded), or null. */
export function validateAllowanceAmount(n: number, { allowZero = false }: { allowZero?: boolean } = {}): string | null {
	if (!Number.isFinite(n)) return ALLOWANCE_MESSAGES.amountNumber;
	if (n < 0) return ALLOWANCE_MESSAGES.amountNegative;
	if (n === 0 && !allowZero) return ALLOWANCE_MESSAGES.amountZero;
	if (!hasAtMostTwoDecimals(n)) return ALLOWANCE_MESSAGES.amountDecimals;
	if (n > MAX_ALLOWANCE_AMOUNT) return ALLOWANCE_MESSAGES.amountTooLarge;
	return null;
}

export interface AllowanceValues {
	type: AllowanceTypeValue;
	customName: string | null;
	amount: number;
	details: string | null;
	effectiveFrom: string;
	endMonth: string | null;
}

/** Field-level validation of a recurring allowance (the overlap rule needs the employee's other rows: see findOverlap). */
export function validateAllowanceValues(v: AllowanceValues): string | null {
	if (!ALLOWANCE_TYPES.includes(v.type)) return ALLOWANCE_MESSAGES.typeInvalid;
	const amountError = validateAllowanceAmount(v.amount);
	if (amountError) return amountError;
	if (v.type === "OTHER") {
		if (!v.customName || !v.customName.trim()) return ALLOWANCE_MESSAGES.nameRequired;
		if (v.customName.length > MAX_CUSTOM_NAME_LENGTH) return ALLOWANCE_MESSAGES.nameLength;
	} else if (v.customName) return ALLOWANCE_MESSAGES.nameNotAllowed;
	if (v.details && v.details.length > MAX_DETAILS_LENGTH) return ALLOWANCE_MESSAGES.detailsLength;
	if (!isMonth(v.effectiveFrom) || (v.endMonth !== null && !isMonth(v.endMonth))) return ALLOWANCE_MESSAGES.monthInvalid;
	if (v.endMonth !== null && v.endMonth < v.effectiveFrom) return ALLOWANCE_MESSAGES.endBeforeStart;
	return null;
}

/** The first of the employee's other allowances that would double-count with `candidate` (same type, or same name for OTHER, overlapping months). */
export function findOverlap<T extends { id: number } & Pick<AllowanceValues, "type" | "customName" | "effectiveFrom" | "endMonth">>(candidate: Pick<AllowanceValues, "type" | "customName" | "effectiveFrom" | "endMonth">, others: T[], ignoreId?: number): T | null {
	const sameKey = (o: T) => (candidate.type === "OTHER" ? o.type === "OTHER" && (o.customName ?? "").trim().toLowerCase() === (candidate.customName ?? "").trim().toLowerCase() : o.type === candidate.type);
	return others.find((o) => o.id !== ignoreId && sameKey(o) && monthRangesOverlap(candidate, o)) ?? null;
}

/** Display name of a recurring allowance: the type label, or the custom name for "Other". */
export function allowanceName(a: { type: AllowanceTypeValue; customName: string | null }): string {
	return a.type === "OTHER" && a.customName ? a.customName : ALLOWANCE_TYPE_LABELS[a.type];
}

export interface AllowanceChangeShape {
	type: AllowanceTypeValue;
	customName: string | null;
	amount: number;
	details: string | null;
	effectiveFrom: string;
	endMonth: string | null;
}

/** " — changed: amount 500 → 600, until — → 2027-03" (old → new for every field that changed); "" when nothing changed. */
export function describeAllowanceChange(before: AllowanceChangeShape, after: AllowanceChangeShape): string {
	const parts: string[] = [];
	if (before.type !== after.type) parts.push(`type ${ALLOWANCE_TYPE_LABELS[before.type]} → ${ALLOWANCE_TYPE_LABELS[after.type]}`);
	if ((before.customName ?? "") !== (after.customName ?? "")) parts.push(`name ${before.customName ?? "—"} → ${after.customName ?? "—"}`);
	if (toFils(before.amount) !== toFils(after.amount)) parts.push(`amount ${fromFils(toFils(before.amount)).toFixed(2)} → ${fromFils(toFils(after.amount)).toFixed(2)}`);
	if ((before.details ?? "") !== (after.details ?? "")) parts.push(`details ${before.details ?? "—"} → ${after.details ?? "—"}`);
	if (before.effectiveFrom !== after.effectiveFrom) parts.push(`from ${before.effectiveFrom} → ${after.effectiveFrom}`);
	if ((before.endMonth ?? "") !== (after.endMonth ?? "")) parts.push(`until ${before.endMonth ?? "—"} → ${after.endMonth ?? "—"}`);
	return parts.length ? ` — changed: ${parts.join(", ")}` : "";
}

export interface PayChangeShape {
	kind: PayKind;
	amount: number;
	month: string;
	note: string | null;
}

/** Same for a monthly payment (Bonus row). */
export function describePayChange(before: PayChangeShape, after: PayChangeShape): string {
	const parts: string[] = [];
	if (before.kind !== after.kind) parts.push(`type ${PAY_KIND_LABELS[before.kind]} → ${PAY_KIND_LABELS[after.kind]}`);
	if (toFils(before.amount) !== toFils(after.amount)) parts.push(`amount ${fromFils(toFils(before.amount)).toFixed(2)} → ${fromFils(toFils(after.amount)).toFixed(2)}`);
	if (before.month !== after.month) parts.push(`month ${before.month} → ${after.month}`);
	if ((before.note ?? "") !== (after.note ?? "")) parts.push(`details ${before.note ?? "—"} → ${after.note ?? "—"}`);
	return parts.length ? ` — changed: ${parts.join(", ")}` : "";
}
