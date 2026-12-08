import React from "react";
import prismaClient from "@/lib/prisma";
import { computeLeaveSalary } from "@/lib/hr-payroll";
import { currentMonthDubai, todayYmdDubai } from "@/lib/hr-dates";
import { getLeaveSalaryRows } from "@/lib/hr-leave-salary-server";
import { withRole } from "@/lib/page-guard";
import LeaveSalarySection from "./components/LeaveSalarySection";

async function page({ params }: { params: Promise<{ slug: string }> }) {
	const userId = Number((await params).slug);
	if (!Number.isInteger(userId) || userId <= 0) return <div className='text-red-500 p-4'>Employee not found.</div>;

	const [user, rows, leavePenalties] = await Promise.all([
		prismaClient.user.findUnique({ where: { id: userId }, select: { fullName: true, employeeProfile: { select: { basicSalary: true, joiningDate: true, leaveSalaryOverride: true } } } }),
		getLeaveSalaryRows({ userId }),
		prismaClient.penalty.findMany({ where: { userId, type: "LEAVE_SALARY_DEDUCTION", amount: { not: null } }, select: { amount: true } }),
	]);
	if (!user) return <div className='text-red-500 p-4'>Employee not found.</div>;

	const profile = user.employeeProfile;
	const accrual = computeLeaveSalary(
		{ basicSalary: profile?.basicSalary ?? 0, joiningDate: profile?.joiningDate ?? null, leaveSalaryOverride: profile?.leaveSalaryOverride ?? null },
		leavePenalties.map((p) => p.amount!)
	);

	return (
		<LeaveSalarySection
			userId={userId}
			fullName={user.fullName}
			rows={rows}
			profileBasic={profile?.basicSalary ?? 0}
			thisYear={Number(currentMonthDubai().slice(0, 4))}
			today={todayYmdDubai()}
			autoAccrual={{ balance: accrual.balance, completedYears: accrual.completedYears, isOverridden: accrual.isOverridden }}
		/>
	);
}

export default withRole(["ADMIN", "HR_MANAGER"], page);
