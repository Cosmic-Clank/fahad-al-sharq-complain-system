// Payroll math for the HR system. All money values are AED floats — always
// pass results through round2() before storing or displaying. computePayslip sums in whole fils (exact).
import { allowanceName, PAY_KIND_LABELS, type AllowanceTypeValue, type PayKind } from "./hr-allowances";
import { fromFils, toFils } from "./hr-leave-salary";

export function round2(n: number): number {
	return Math.round(n * 100) / 100;
}

/** Completed years of service since joining (0 if no joining date or in the future). */
export function yearsOfServiceCompleted(joiningDate: Date | null | undefined, now: Date = new Date()): number {
	if (!joiningDate) return 0;
	let years = now.getFullYear() - joiningDate.getFullYear();
	const anniversaryThisYear = new Date(joiningDate);
	anniversaryThisYear.setFullYear(now.getFullYear());
	if (now < anniversaryThisYear) years -= 1;
	return Math.max(0, years);
}

export interface LeaveSalaryInput {
	basicSalary: number;
	joiningDate: Date | null;
	leaveSalaryOverride: number | null;
}

export interface LeaveSalaryResult {
	accrued: number; // override ?? basic × completed years
	deducted: number; // sum of LEAVE_SALARY_DEDUCTION penalty amounts
	balance: number;
	completedYears: number;
	isOverridden: boolean;
}

/** Leave salary: 1 month basic per completed year of service, admin-overridable, minus leave-salary penalties. */
export function computeLeaveSalary(profile: LeaveSalaryInput, leaveDeductionAmounts: number[], now: Date = new Date()): LeaveSalaryResult {
	const completedYears = yearsOfServiceCompleted(profile.joiningDate, now);
	const isOverridden = profile.leaveSalaryOverride !== null && profile.leaveSalaryOverride !== undefined;
	const accrued = round2(isOverridden ? profile.leaveSalaryOverride! : profile.basicSalary * completedYears);
	const deducted = round2(leaveDeductionAmounts.reduce((s, a) => s + a, 0));
	return { accrued, deducted, balance: round2(accrued - deducted), completedYears, isOverridden };
}

/** Automatic deduction for the 3rd "Other" early leave in a month: 2 days of basic pay. */
export function otherLateDeductionAmount(basicSalary: number): number {
	return round2((basicSalary / 30) * 2);
}

export interface PayslipLine {
	label: string;
	amount: number;
	kind: "earning" | "deduction";
}

/** Recurring allowance already filtered to the payslip month (see allowanceAppliesInMonth). */
export interface PayslipAllowance {
	type: AllowanceTypeValue;
	customName: string | null;
	amount: number;
	details: string | null;
}

export interface PayslipAllowanceBreakdown {
	housing: number;
	transportation: number;
	phone: number;
	/** itemised allowances of type OTHER */
	other: number;
	/** the older single lump sum EmployeeProfile.allowances, not itemised */
	general: number;
}

export interface PayslipResult {
	basic: number;
	/** all recurring allowances: housing + transportation + phone + other + general */
	allowances: number;
	allowanceBreakdown: PayslipAllowanceBreakdown;
	/** payments of kind BONUS / INCENTIVE / OVERTIME recorded for the month */
	totalBonuses: number;
	totalIncentives: number;
	totalOvertime: number;
	gross: number;
	totalDeductions: number;
	net: number;
	lines: PayslipLine[];
}

export interface PayslipBonus {
	amount: number;
	note: string | null;
	/** missing = BONUS (rows from before incentives and overtime existed) */
	kind?: PayKind;
}

export interface PayslipPenalty {
	type: string;
	amount: number | null;
	details: string | null;
	isAutomatic: boolean;
}

/**
 * Monthly payslip: basic + allowances + bonuses/incentives/overtime − SALARY_DEDUCTION penalties.
 * LEAVE_SALARY_DEDUCTION affects the leave balance (not the payslip);
 * TICKET_REMOVAL is informational only.
 *
 * Allowances = the older lump sum (`allowances`, shown as "general") + the itemised recurring allowances that apply to this month
 * (`allowanceItems`). Sums are exact in whole fils. With no itemised allowances the payslip is line-for-line what it always was
 * ("Allowances" as one line), so months recorded before itemising existed do not change.
 */
export function computePayslip(input: { basicSalary: number; allowances: number; allowanceItems?: PayslipAllowance[]; bonuses: PayslipBonus[]; penalties: PayslipPenalty[] }): PayslipResult {
	const basicF = toFils(input.basicSalary);
	const generalF = toFils(input.allowances);
	const items = input.allowanceItems ?? [];

	const lines: PayslipLine[] = [{ label: "Basic salary", amount: fromFils(basicF), kind: "earning" }];

	const byType = { HOUSING: 0, TRANSPORTATION: 0, PHONE: 0, OTHER: 0 } as Record<AllowanceTypeValue, number>;
	if (items.length === 0) {
		lines.push({ label: "Allowances", amount: fromFils(generalF), kind: "earning" });
	} else {
		for (const a of items) {
			const f = toFils(a.amount);
			byType[a.type] += f;
			lines.push({ label: a.details ? `${allowanceName(a)} — ${a.details}` : allowanceName(a), amount: fromFils(f), kind: "earning" });
		}
		if (generalF !== 0) lines.push({ label: "General allowance (not itemised)", amount: fromFils(generalF), kind: "earning" });
	}
	const allowancesF = generalF + byType.HOUSING + byType.TRANSPORTATION + byType.PHONE + byType.OTHER;

	const payF = { BONUS: 0, INCENTIVE: 0, OVERTIME: 0 } as Record<PayKind, number>;
	for (const b of input.bonuses) {
		const kind: PayKind = b.kind ?? "BONUS";
		const f = toFils(b.amount);
		payF[kind] += f;
		const base = PAY_KIND_LABELS[kind];
		lines.push({ label: b.note ? `${base} — ${b.note}` : base, amount: fromFils(f), kind: "earning" });
	}

	let deductionsF = 0;
	for (const p of input.penalties) {
		if (p.type !== "SALARY_DEDUCTION" || p.amount === null) continue;
		deductionsF += toFils(p.amount);
		const label = p.isAutomatic ? "Deduction (automatic) — 3× 'Other' early leave" : p.details ? `Deduction — ${p.details}` : "Salary deduction";
		lines.push({ label, amount: fromFils(toFils(p.amount)), kind: "deduction" });
	}

	const grossF = basicF + allowancesF + payF.BONUS + payF.INCENTIVE + payF.OVERTIME;
	return {
		basic: fromFils(basicF),
		allowances: fromFils(allowancesF),
		allowanceBreakdown: {
			housing: fromFils(byType.HOUSING),
			transportation: fromFils(byType.TRANSPORTATION),
			phone: fromFils(byType.PHONE),
			other: fromFils(byType.OTHER),
			general: fromFils(generalF),
		},
		totalBonuses: fromFils(payF.BONUS),
		totalIncentives: fromFils(payF.INCENTIVE),
		totalOvertime: fromFils(payF.OVERTIME),
		gross: fromFils(grossF),
		totalDeductions: fromFils(deductionsF),
		net: fromFils(grossF - deductionsF),
		lines,
	};
}
