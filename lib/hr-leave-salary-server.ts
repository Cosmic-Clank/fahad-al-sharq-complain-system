// Reads leave-salary records. Callers must have passed requireHrAccess() (these functions do not check).
import prismaClient from "./prisma";
import { HR_STAFF_ROLES } from "./hr-roles";
import { LEAVE_SALARY_STATUSES, leaveSalaryStatusOf, outstandingOf, totalDueOf, type LeaveSalaryRow, type LeaveSalaryStatus } from "./hr-leave-salary";

export interface LeaveSalaryFilter {
	userId?: number;
	year?: number;
	status?: LeaveSalaryStatus;
}

/** Cleans the `?year=&status=` query values; anything unrecognised means "no filter". */
export function parseLeaveSalaryFilter(sp: { year?: string; status?: string }): { year?: number; status?: LeaveSalaryStatus } {
	const year = sp.year && /^\d{4}$/.test(sp.year) ? Number(sp.year) : undefined;
	const status = LEAVE_SALARY_STATUSES.find((s) => s === sp.status);
	return { year, status };
}

/**
 * Records newest year first, then by employee name. Status is derived, so it is filtered here rather than in SQL
 * (the table holds at most one row per employee per year).
 */
export async function getLeaveSalaryRows(filter: LeaveSalaryFilter = {}): Promise<LeaveSalaryRow[]> {
	const records = await prismaClient.leaveSalaryPayment.findMany({
		where: { userId: filter.userId, entitlementYear: filter.year, user: { role: { in: HR_STAFF_ROLES } } },
		include: { user: { select: { fullName: true, username: true } } },
		orderBy: [{ entitlementYear: "desc" }, { user: { fullName: "asc" } }, { id: "asc" }],
	});
	const rows = records.map<LeaveSalaryRow>((r) => ({
		id: r.id,
		userId: r.userId,
		fullName: r.user.fullName,
		username: r.user.username,
		entitlementYear: r.entitlementYear,
		leaveDays: r.leaveDays,
		basicSalary: r.basicSalary,
		dailyRate: r.dailyRate,
		amount: r.amount,
		arrearsDays: r.arrearsDays,
		arrearsAmount: r.arrearsAmount,
		paidAmount: r.paidAmount,
		paymentDate: r.paymentDate,
		notes: r.notes,
		due: totalDueOf(r),
		outstanding: outstandingOf(r),
		status: leaveSalaryStatusOf(r),
	}));
	return filter.status ? rows.filter((r) => r.status === filter.status) : rows;
}

/** Years that have at least one record (newest first), for the year filter. */
export async function getLeaveSalaryYears(): Promise<number[]> {
	const years = await prismaClient.leaveSalaryPayment.findMany({ distinct: ["entitlementYear"], select: { entitlementYear: true }, orderBy: { entitlementYear: "desc" } });
	return years.map((y) => y.entitlementYear);
}
