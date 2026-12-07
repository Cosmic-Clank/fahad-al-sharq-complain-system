// What a private job was charged: labour / work value + VAT = total. Client-safe (no server imports).
//
// Storage (Complaint): `chargedAmount` = the VAT-INCLUSIVE total (what it always was, so every existing consumer
// keeps working), `chargedVatRate` = 5 or 0 (percent), `chargedVatAmount` = the VAT in AED. Labour = total - VAT
// (never stored). Charges recorded before VAT existed have both VAT columns null = "no breakdown": only the total is
// known and nothing estimates a split. The maths is `lib/vat.ts` (whole fils, half-up, net + VAT = total exactly).
import { storedVat, restockVatTotals, type VatBreakdown } from "@/lib/vat";

const toFils = (aed: number) => Math.round(aed * 100);
const fromFils = (fils: number) => fils / 100;

/** The breakdown of a saved charge, or null when it has none (no amount, or recorded before VAT was added). */
export function chargeBreakdown(total: number | null, vatRate: number | null, vatAmount: number | null): VatBreakdown | null {
	return storedVat(total, vatRate, vatAmount);
}

/** One job's figures as the reports show them: labour/VAT are null when the job has no VAT breakdown. */
export interface ChargeFigures {
	/** null = no amount entered yet */
	total: number | null;
	labour: number | null;
	vatRate: number | null;
	vat: number | null;
}

export function chargeFigures(total: number | null, vatRate: number | null, vatAmount: number | null): ChargeFigures {
	const b = chargeBreakdown(total, vatRate, vatAmount);
	return { total, labour: b ? b.net : null, vatRate: b ? b.rate : null, vat: b ? b.vat : null };
}

/** Totals of a list of jobs, exact in whole fils. Jobs without an amount are ignored. */
export interface ChargeTotals {
	/** Everything with an amount: VAT-inclusive = withVat.total + withoutVat.total */
	total: number;
	/** Jobs that have a VAT breakdown: labour + vat = total */
	withVat: { jobs: number; labour: number; vat: number; total: number };
	/** Jobs with an amount but no breakdown (recorded before VAT was added): only their total is known */
	withoutVat: { jobs: number; total: number };
}

export function chargeTotals(rows: { total: number | null; labour: number | null; vat: number | null }[]): ChargeTotals {
	const t = restockVatTotals(rows.map((r) => ({ cost: r.total, net: r.labour, vatAmount: r.vat })));
	return {
		total: t.total,
		withVat: { jobs: t.vat.rows, labour: t.vat.net, vat: t.vat.vat, total: t.vat.total },
		withoutVat: { jobs: t.withoutVat.count, total: t.withoutVat.total },
	};
}

/** For the activity log: "105.01 AED (labour 100.01 + VAT 5% 5.00)" / "100 AED (no VAT breakdown)". */
export function chargeText(total: number | null, vatRate: number | null, vatAmount: number | null): string {
	if (total === null) return "none";
	const b = chargeBreakdown(total, vatRate, vatAmount);
	if (!b) return `${total} AED (no VAT breakdown)`;
	const f = (n: number) => fromFils(toFils(n)).toFixed(2);
	return `${f(total)} AED (labour ${f(b.net)} + VAT ${b.rate}% ${f(b.vat)})`;
}
