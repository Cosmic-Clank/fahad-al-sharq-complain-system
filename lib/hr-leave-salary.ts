// Leave-salary records (money paid in lieu of annual leave). Client-safe: the dialog uses these for the live
// suggestion and the server actions use the very same functions to validate and recalculate.
//
// FORMULA (UAE practice: leave pay is based on the BASIC wage only, a month is 30 calendar days):
//     daily rate = basic salary / 30
//     suggested leave salary = basic salary / 30 x leave days
// The system's `EmployeeProfile.basicSalary` is the basic wage (allowances are a separate field and are NOT used).
// The suggestion is only a starting point: the amount is typed by HR and can be changed.
//
// All money maths is done in whole fils (1/100 AED) as integers, so there is no floating-point drift; the suggestion is
// rounded half-up to the fils. Days are in steps of 0.5 (internally "half days").
//
// PAYMENTS ARE INSTALMENTS. Every payment is its own row (LeaveSalaryInstalment: amount + Dubai date + note), so paying the rest of a
// record in a later month never moves what was paid in an earlier one. "Paid so far" = the sum of the instalments;
// LeaveSalaryPayment.paidAmount / paymentDate are only a cache of it (sum / latest date) that the server keeps in step in the same
// transaction as every instalment change. The Salary Summary's "Leave salary paid" is the sum of the instalments dated in the month.
//
// Status is never stored; it is derived from what has been paid:
//   paid = 0            -> ACCRUED     (owed, nothing paid yet)
//   0 < paid < due      -> PARTLY_PAID
//   paid >= due         -> PAID
// where due = amount + arrearsAmount.

export const LEAVE_DAYS_PER_MONTH = 30;
export const MAX_LEAVE_SALARY_AMOUNT = 10_000_000;
export const MAX_LEAVE_DAYS = 366;
export const MAX_ARREARS_DAYS = 3660;
export const MIN_ENTITLEMENT_YEAR = 2000;

export type LeaveSalaryStatus = "ACCRUED" | "PARTLY_PAID" | "PAID";
export const LEAVE_SALARY_STATUSES: readonly LeaveSalaryStatus[] = ["ACCRUED", "PARTLY_PAID", "PAID"];

export const LEAVE_SALARY_STATUS_LABELS: Record<LeaveSalaryStatus, string> = {
	ACCRUED: "Accrued (unpaid)",
	PARTLY_PAID: "Partly paid",
	PAID: "Paid",
};

export const LEAVE_SALARY_STATUS_STYLES: Record<LeaveSalaryStatus, string> = {
	ACCRUED: "bg-amber-100 text-amber-800",
	PARTLY_PAID: "bg-blue-100 text-blue-800",
	PAID: "bg-green-100 text-green-800",
};

/** Validation messages (keep in sync with lib/messages-ar.ts). */
export const LEAVE_SALARY_MESSAGES = {
	year: "Choose the entitlement year (the year of leave the money is for).",
	yearFuture: "The entitlement year cannot be more than one year ahead.",
	days: "Leave days must be between 0 and 366, in steps of half a day.",
	arrearsDays: "Arrears days must be between 0 and 3660, in steps of half a day.",
	money: "Amounts must be between 0 and 10,000,000 AED with at most 2 decimals.",
	nothingDue: "Enter the leave salary or the arrears amount - the total due cannot be zero.",
	paidOverDue: "The amount paid cannot be more than the total due.",
	paidNeedsDate: "Enter the payment date for the amount paid.",
	dateNeedsPaid: "A payment date needs an amount paid. Leave the date empty while nothing is paid.",
	dateInvalid: "The payment date must be a real date.",
	dateFuture: "The payment date cannot be in the future.",
	dateTooOld: "The payment date is too far in the past.",
	notes: "Notes are too long (500 characters at most).",
	instalmentAmount: "The payment must be more than 0 and at most 10,000,000 AED, with at most 2 decimals.",
	instalmentNote: "The note is too long (200 characters at most).",
	instalmentNotFound: "Payment not found.",
	nothingToPay: "This record is already paid in full.",
	changedByOthers: "This record was changed by someone else. Reload the page and try again.",
} as const;

export const MAX_INSTALMENT_NOTE = 200;

export const toFils = (aed: number): number => Math.round(aed * 100);
export const fromFils = (fils: number): number => fils / 100;

/** AED rounded to the fils (2 decimals) without drift. */
export const roundAed = (aed: number): number => fromFils(toFils(aed));

/** True when `n` is a finite AED amount with at most 2 decimals. */
export function hasAtMostTwoDecimals(n: number): boolean {
	return Number.isFinite(n) && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
}

/** True when `n` is a whole number of half days (0, 0.5, 1, ...). */
export function isHalfDayStep(n: number): boolean {
	return Number.isFinite(n) && Math.abs(n * 2 - Math.round(n * 2)) < 1e-9;
}

/** round(a / b) half-up for non-negative integers, exact. */
function divRoundHalfUp(a: number, b: number): number {
	return Math.floor((2 * a + b) / (2 * b));
}

/** Daily rate = basic / 30, rounded half-up to the fils. */
export function dailyRateOf(basicSalary: number): number {
	return fromFils(divRoundHalfUp(toFils(basicSalary), LEAVE_DAYS_PER_MONTH));
}

/** Suggested leave salary = basic / 30 x days, computed exactly in fils (half days allowed), rounded half-up. */
export function suggestLeaveSalary(basicSalary: number, days: number): number {
	const halfDays = Math.round(days * 2);
	return fromFils(divRoundHalfUp(toFils(basicSalary) * halfDays, LEAVE_DAYS_PER_MONTH * 2));
}

/** Total owed on a record: this year's leave salary plus the arrears settled with it (exact, in fils). */
export function totalDueOf(r: { amount: number; arrearsAmount: number }): number {
	return fromFils(toFils(r.amount) + toFils(r.arrearsAmount));
}

/** Still to pay (never negative). */
export function outstandingOf(r: { amount: number; arrearsAmount: number; paidAmount: number }): number {
	return fromFils(Math.max(0, toFils(r.amount) + toFils(r.arrearsAmount) - toFils(r.paidAmount)));
}

export function leaveSalaryStatusOf(r: { amount: number; arrearsAmount: number; paidAmount: number }): LeaveSalaryStatus {
	const paid = toFils(r.paidAmount);
	if (paid <= 0) return "ACCRUED";
	return paid >= toFils(r.amount) + toFils(r.arrearsAmount) ? "PAID" : "PARTLY_PAID";
}

export interface LeaveSalaryTotals {
	count: number;
	days: number;
	amount: number;
	arrearsDays: number;
	arrearsAmount: number;
	due: number;
	paid: number;
	/** unpaid / still owed, summed over every record */
	outstanding: number;
	/** how many records still have something unpaid */
	unpaidRecords: number;
}

export function totalsOf(rows: { leaveDays: number; amount: number; arrearsDays: number; arrearsAmount: number; paidAmount: number }[]): LeaveSalaryTotals {
	let days2 = 0;
	let arrearsDays2 = 0;
	let amount = 0;
	let arrearsAmount = 0;
	let paid = 0;
	let outstanding = 0;
	let unpaidRecords = 0;
	for (const r of rows) {
		days2 += Math.round(r.leaveDays * 2);
		arrearsDays2 += Math.round(r.arrearsDays * 2);
		amount += toFils(r.amount);
		arrearsAmount += toFils(r.arrearsAmount);
		paid += toFils(r.paidAmount);
		const out = Math.max(0, toFils(r.amount) + toFils(r.arrearsAmount) - toFils(r.paidAmount));
		outstanding += out;
		if (out > 0) unpaidRecords += 1;
	}
	return {
		count: rows.length,
		days: days2 / 2,
		amount: fromFils(amount),
		arrearsDays: arrearsDays2 / 2,
		arrearsAmount: fromFils(arrearsAmount),
		due: fromFils(amount + arrearsAmount),
		paid: fromFils(paid),
		outstanding: fromFils(outstanding),
		unpaidRecords,
	};
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** True for a real calendar date written "YYYY-MM-DD". */
export function isRealYmd(ymd: string): boolean {
	if (!YMD.test(ymd)) return false;
	const d = new Date(`${ymd}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === ymd;
}

/** Checks a payment date against today's Dubai date. Returns an English message or null. */
export function validatePaymentDate(date: string, today: string): string | null {
	if (!isRealYmd(date)) return LEAVE_SALARY_MESSAGES.dateInvalid;
	if (date > today) return LEAVE_SALARY_MESSAGES.dateFuture;
	if (date < `${MIN_ENTITLEMENT_YEAR}-01-01`) return LEAVE_SALARY_MESSAGES.dateTooOld;
	return null;
}

/** "The payment is more than what is still unpaid (AED 2,500.00)." (its Arabic pattern is in lib/messages-ar.ts) */
export function instalmentOverMessage(outstandingFils: number): string {
	return `The payment is more than what is still unpaid (AED ${(outstandingFils / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}).`;
}

/**
 * Checks one payment against what is still unpaid on its record (`outstandingFils` = due - already paid, whole fils).
 * Any date is fine as long as it is a real Dubai date that is not in the future: instalments are independent of each other.
 */
export function validateInstalment(amount: number, paidOn: string, today: string, outstandingFils: number): string | null {
	if (!Number.isFinite(amount) || !hasAtMostTwoDecimals(amount) || amount <= 0 || amount > MAX_LEAVE_SALARY_AMOUNT) return LEAVE_SALARY_MESSAGES.instalmentAmount;
	const dateProblem = validatePaymentDate(paidOn, today);
	if (dateProblem) return dateProblem;
	if (outstandingFils <= 0) return LEAVE_SALARY_MESSAGES.nothingToPay;
	if (toFils(amount) > outstandingFils) return instalmentOverMessage(outstandingFils);
	return null;
}

/** One payment of a record, as the pages read it. */
export interface LeaveSalaryInstalmentRow {
	id: number;
	amount: number;
	/** "YYYY-MM-DD" (Dubai) */
	paidOn: string;
	note: string | null;
	createdByName: string | null;
	/** ISO timestamp */
	createdAt: string;
}

/** Sum of instalments (exact, in fils) and the latest payment date (null when there are none). */
export function summariseInstalments(list: { amount: number; paidOn: string }[]): { paidFils: number; lastDate: string | null } {
	let paidFils = 0;
	let lastDate: string | null = null;
	for (const i of list) {
		paidFils += toFils(i.amount);
		if (lastDate === null || i.paidOn > lastDate) lastDate = i.paidOn;
	}
	return { paidFils, lastDate };
}

export interface LeaveSalaryValues {
	entitlementYear: number;
	leaveDays: number;
	basicSalary: number;
	amount: number;
	arrearsDays: number;
	arrearsAmount: number;
	paidAmount: number;
	paymentDate: string | null;
}

/**
 * The money / date rules shared by the form and the server. `thisYear` and `today` are Dubai-local.
 * Returns the first problem as an English message, or null when the values are acceptable.
 */
export function validateLeaveSalaryValues(v: LeaveSalaryValues, thisYear: number, today: string): string | null {
	if (!Number.isInteger(v.entitlementYear) || v.entitlementYear < MIN_ENTITLEMENT_YEAR) return LEAVE_SALARY_MESSAGES.year;
	if (v.entitlementYear > thisYear + 1) return LEAVE_SALARY_MESSAGES.yearFuture;
	if (!isHalfDayStep(v.leaveDays) || v.leaveDays < 0 || v.leaveDays > MAX_LEAVE_DAYS) return LEAVE_SALARY_MESSAGES.days;
	if (!isHalfDayStep(v.arrearsDays) || v.arrearsDays < 0 || v.arrearsDays > MAX_ARREARS_DAYS) return LEAVE_SALARY_MESSAGES.arrearsDays;
	for (const m of [v.basicSalary, v.amount, v.arrearsAmount, v.paidAmount]) {
		if (!hasAtMostTwoDecimals(m) || m < 0 || m > MAX_LEAVE_SALARY_AMOUNT) return LEAVE_SALARY_MESSAGES.money;
	}
	const due = toFils(v.amount) + toFils(v.arrearsAmount);
	if (due <= 0) return LEAVE_SALARY_MESSAGES.nothingDue;
	const paid = toFils(v.paidAmount);
	if (paid > due) return LEAVE_SALARY_MESSAGES.paidOverDue;
	if (paid > 0 && !v.paymentDate) return LEAVE_SALARY_MESSAGES.paidNeedsDate;
	if (paid === 0 && v.paymentDate) return LEAVE_SALARY_MESSAGES.dateNeedsPaid;
	if (v.paymentDate) return validatePaymentDate(v.paymentDate, today);
	return null;
}

/** The record as the pages and exports read it (everything a row needs, already derived). */
export interface LeaveSalaryRow {
	id: number;
	userId: number;
	fullName: string;
	username: string;
	entitlementYear: number;
	leaveDays: number;
	basicSalary: number;
	dailyRate: number;
	amount: number;
	arrearsDays: number;
	arrearsAmount: number;
	/** Sum of the instalments */
	paidAmount: number;
	/** Date of the latest instalment; null while nothing is paid */
	paymentDate: string | null;
	notes: string | null;
	due: number;
	outstanding: number;
	status: LeaveSalaryStatus;
	/** The row's version (ISO timestamp): the edit form sends it back, and the save is refused if the row changed meanwhile */
	updatedAt: string;
	/** Every payment, oldest date first */
	instalments: LeaveSalaryInstalmentRow[];
}

/** Plain-text "old -> new" for the activity log: only the fields that changed. */
export function describeLeaveSalaryChange(before: LeaveSalaryValues & { notes: string | null }, after: LeaveSalaryValues & { notes: string | null }): string {
	const fields: [keyof LeaveSalaryValues | "notes", string][] = [
		["entitlementYear", "year"],
		["leaveDays", "days"],
		["basicSalary", "basic"],
		["amount", "amount"],
		["arrearsDays", "arrears days"],
		["arrearsAmount", "arrears amount"],
		["paidAmount", "paid"],
		["paymentDate", "payment date"],
		["notes", "notes"],
	];
	const show = (v: unknown) => (v === null || v === undefined || v === "" ? "none" : String(v));
	const changes = fields.filter(([k]) => before[k] !== after[k]).map(([k, label]) => `${label} ${show(before[k])} -> ${show(after[k])}`);
	return changes.length ? changes.join("; ") : "no changes";
}
