// Server-side reads of itemised allowances. Callers must already have checked HR access.
import prismaClient from "./prisma";
import type { PayslipAllowance } from "./hr-payroll";

/** The employee's itemised recurring allowances that apply to a "YYYY-MM" payslip month, in a stable order. */
export async function getAllowanceItemsForMonth(userId: number, month: string): Promise<PayslipAllowance[]> {
	const rows = await prismaClient.employeeAllowance.findMany({
		where: { userId, effectiveFrom: { lte: month }, OR: [{ endMonth: null }, { endMonth: { gte: month } }] },
		select: { type: true, customName: true, amount: true, details: true },
		orderBy: [{ type: "asc" }, { id: "asc" }],
	});
	return rows;
}
