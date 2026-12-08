// Reads leave-salary records. Callers must have passed requireHrAccess() (these functions do not check).
import prismaClient from "./prisma";
import { HR_STAFF_ROLES } from "./hr-roles";
import { fromFils, LEAVE_SALARY_STATUSES, leaveSalaryStatusOf, outstandingOf, summariseInstalments, totalDueOf, type LeaveSalaryRow, type LeaveSalaryStatus } from "./hr-leave-salary";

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
 * (the table holds at most one row per employee per year). "Paid" and "payment date" come from the instalments (the source of
 * truth); the columns of the same names on the record are only a cache of them.
 */
export async function getLeaveSalaryRows(filter: LeaveSalaryFilter = {}): Promise<LeaveSalaryRow[]> {
	const records = await prismaClient.leaveSalaryPayment.findMany({
		where: { userId: filter.userId, entitlementYear: filter.year, user: { role: { in: HR_STAFF_ROLES } } },
		include: {
			user: { select: { fullName: true, username: true } },
			instalments: { orderBy: [{ paidOn: "asc" }, { id: "asc" }] },
		},
		orderBy: [{ entitlementYear: "desc" }, { user: { fullName: "asc" } }, { id: "asc" }],
	});
	const rows = records.map<LeaveSalaryRow>((r) => {
		const { paidFils, lastDate } = summariseInstalments(r.instalments);
		const paidAmount = fromFils(paidFils);
		return {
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
			paidAmount,
			paymentDate: lastDate,
			notes: r.notes,
			due: totalDueOf(r),
			outstanding: outstandingOf({ ...r, paidAmount }),
			status: leaveSalaryStatusOf({ ...r, paidAmount }),
			updatedAt: r.updatedAt.toISOString(),
			instalments: r.instalments.map((i) => ({ id: i.id, amount: i.amount, paidOn: i.paidOn, note: i.note, createdByName: i.createdByName, createdAt: i.createdAt.toISOString() })),
		};
	});
	return filter.status ? rows.filter((r) => r.status === filter.status) : rows;
}

/** Years that have at least one record (newest first), for the year filter. */
export async function getLeaveSalaryYears(): Promise<number[]> {
	const years = await prismaClient.leaveSalaryPayment.findMany({ distinct: ["entitlementYear"], select: { entitlementYear: true }, orderBy: { entitlementYear: "desc" } });
	return years.map((y) => y.entitlementYear);
}
