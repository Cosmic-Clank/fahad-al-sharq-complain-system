// VAT on restock costs (UAE VAT, 5%). Client-safe (no server imports): the forms use it for the live
// Net / VAT / Total preview, and the server actions use the very same functions to recalculate
// everything from what was typed — the client's numbers are never stored.
//
// How it is stored (InventoryTransaction): `cost` = the VAT-INCLUSIVE total (what it always was, so every
// existing total keeps working), `vatRate` = 5 or 0 (percent), `vatAmount` = the VAT in AED.
// net = cost - vatAmount. Restocks recorded before VAT was added have vatRate/vatAmount = null
// ("no breakdown": only their VAT-inclusive total is known).
//
// All maths is done in whole fils (1/100 AED) as integers, and VAT is rounded half-up to the fils, so
// net + VAT === total exactly, whichever way the amount was entered.
import { z } from "zod";

export const UAE_VAT_RATE = 5;
/** Rates the system accepts: standard-rated (5%) or VAT-exempt / zero-rated (0%). */
export const VAT_RATES = [0, UAE_VAT_RATE] as const;
export type VatRate = (typeof VAT_RATES)[number];

/** Whether the amount that was typed already includes VAT (INCL) or VAT is still to be added on top (EXCL). */
export type VatMode = "INCL" | "EXCL";
export const VAT_MODES: readonly VatMode[] = ["INCL", "EXCL"];

/** Validation messages (keep in sync with lib/messages-ar.ts). */
export const VAT_MESSAGES = {
	rateRequired: "Please choose the VAT: 5% or no VAT.",
	rateInvalid: "VAT must be 5% or 0%.",
	modeInvalid: "Please say whether the amount includes VAT or not.",
} as const;

export interface VatBreakdown {
	/** percent */
	rate: number;
	/** AED, before VAT */
	net: number;
	/** AED */
	vat: number;
	/** AED, VAT included = what is stored as `cost` */
	gross: number;
}

const toFils = (aed: number) => Math.round(aed * 100);
const fromFils = (fils: number) => fils / 100;

/** round(a / b) half-up for non-negative integers, exact (no floating point division). */
function divRoundHalfUp(a: number, b: number): number {
	return Math.floor((2 * a + b) / (2 * b));
}

/**
 * Net / VAT / total of an amount.
 * - `INCL`: `amount` is the total with VAT (as on the bill's "total" line); VAT = total × rate ⁄ (100 + rate).
 * - `EXCL`: `amount` is before VAT; VAT = amount × rate ⁄ 100, total = amount + VAT.
 * VAT is rounded half-up to the fils; the other figure is derived by subtraction/addition, so net + VAT = total.
 */
export function computeVat(amount: number, mode: VatMode, rate: number): VatBreakdown {
	const fils = toFils(amount);
	if (mode === "INCL") {
		const vat = divRoundHalfUp(fils * rate, 100 + rate);
		return { rate, net: fromFils(fils - vat), vat: fromFils(vat), gross: fromFils(fils) };
	}
	const vat = divRoundHalfUp(fils * rate, 100);
	return { rate, net: fromFils(fils), vat: fromFils(vat), gross: fromFils(fils + vat) };
}

/** Sum of breakdowns, exact in fils. */
export function sumVat(parts: VatBreakdown[]): { net: number; vat: number; gross: number } {
	let net = 0;
	let vat = 0;
	for (const p of parts) {
		net += toFils(p.net);
		vat += toFils(p.vat);
	}
	return { net: fromFils(net), vat: fromFils(vat), gross: fromFils(net + vat) };
}

/** What gets saved for one amount: the VAT-inclusive `cost`, and the VAT columns (both null = "not recorded"). */
export interface PricedAmount {
	cost: number;
	vatRate: number | null;
	vatAmount: number | null;
	/** null when no VAT is recorded */
	vat: VatBreakdown | null;
}

/** `rate` undefined = "not recorded" (only for restocks that never had VAT): the amount is kept as the total, no breakdown. */
export function priceAmount(amount: number, mode: VatMode, rate: number | undefined): PricedAmount {
	if (rate === undefined) return { cost: fromFils(toFils(amount)), vatRate: null, vatAmount: null, vat: null };
	const vat = computeVat(amount, mode, rate);
	return { cost: vat.gross, vatRate: vat.rate, vatAmount: vat.vat, vat };
}

/** "5% = 0.48 AED" / "none" — for the activity log. */
export function vatText(rate: number | null, amount: number | null): string {
	return rate === null || amount === null ? "none" : `${rate}% = ${amount} AED`;
}

/** The breakdown of a saved restock, or null when it has none (recorded before VAT was added). */
export function storedVat(cost: number | null, vatRate: number | null, vatAmount: number | null): VatBreakdown | null {
	if (cost === null || vatRate === null || vatAmount === null) return null;
	return { rate: vatRate, net: fromFils(toFils(cost) - toFils(vatAmount)), vat: vatAmount, gross: cost };
}

/** The same figures the user sees on the form, as text ("5%" / "0%"). */
export function vatRateLabel(rate: number | null): string {
	return rate === null ? "—" : `${rate}%`;
}

// ───────────────────────── form values ─────────────────────────

/** What the VAT select holds: "5", "0", or "" (= not recorded; only offered when editing a restock that has no VAT breakdown). */
export type VatRateChoice = "5" | "0" | "";

const blank = (v: unknown) => (v === "" || v === null || v === undefined ? undefined : v);

/** The VAT rate typed on a form / sent to a server action: 5 or 0, required. */
export const vatRateField = z.preprocess(
	blank,
	z
		.coerce.number({ required_error: VAT_MESSAGES.rateRequired, invalid_type_error: VAT_MESSAGES.rateInvalid })
		.refine((v) => (VAT_RATES as readonly number[]).includes(v), VAT_MESSAGES.rateInvalid)
);

/** Same, but empty is allowed (= "not recorded"): only for restocks that never had a VAT breakdown. */
export const vatRateOptionalField = z.preprocess(
	blank,
	z
		.coerce.number({ invalid_type_error: VAT_MESSAGES.rateInvalid })
		.refine((v) => (VAT_RATES as readonly number[]).includes(v), VAT_MESSAGES.rateInvalid)
		.optional()
);

export const vatModeField = z.enum(["INCL", "EXCL"], { errorMap: () => ({ message: VAT_MESSAGES.modeInvalid }) });

/** Cost text shown for a saved restock in the "amount includes VAT" mode (the saved total). */
export function costAsEntered(cost: number | null): string {
	return cost === null ? "" : String(Math.round(cost * 100) / 100);
}

/** Form default for the VAT select of a saved restock: its rate, or "" when it has none. */
export function rateChoiceOf(vatRate: number | null): VatRateChoice {
	return vatRate === null ? "" : vatRate === 0 ? "0" : "5";
}

// ───────────────────────── report totals ─────────────────────────

export interface RestockVatTotals {
	/** Everything with a cost: VAT-inclusive, = vat.total + withoutVat.total */
	total: number;
	/** Restocks that have a VAT breakdown: net + vat = total */
	vat: { rows: number; net: number; vat: number; total: number };
	/** Restocks with a cost but no breakdown (recorded before VAT was added): only their total is known */
	withoutVat: { count: number; total: number };
}

/** Totals of a list of restocks, in whole fils. Rows without a cost (very old restocks) are ignored. */
export function restockVatTotals(rows: { cost: number | null; net: number | null; vatAmount: number | null }[]): RestockVatTotals {
	let net = 0;
	let vat = 0;
	let vatTotal = 0;
	let vatRows = 0;
	let plain = 0;
	let plainCount = 0;
	for (const r of rows) {
		if (r.cost === null) continue;
		const cost = toFils(r.cost);
		if (r.net !== null && r.vatAmount !== null) {
			vatRows += 1;
			net += toFils(r.net);
			vat += toFils(r.vatAmount);
			vatTotal += cost;
		} else {
			plainCount += 1;
			plain += cost;
		}
	}
	return {
		total: fromFils(vatTotal + plain),
		vat: { rows: vatRows, net: fromFils(net), vat: fromFils(vat), total: fromFils(vatTotal) },
		withoutVat: { count: plainCount, total: fromFils(plain) },
	};
}
