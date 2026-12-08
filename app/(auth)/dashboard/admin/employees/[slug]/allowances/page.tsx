import React from "react";
import prismaClient from "@/lib/prisma";
import { withRole } from "@/lib/page-guard";
import { currentMonthDubai, monthLabel, shiftMonth } from "@/lib/hr-dates";
import { isMonth } from "@/lib/hr-allowances";
import AllowancesSection from "./components/AllowancesSection";

async function page({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ month?: string }> }) {
	const userId = Number((await params).slug);
	const sp = await searchParams;
	const month = sp.month && isMonth(sp.month) ? sp.month : currentMonthDubai();

	const [profile, allowances, payments] = await Promise.all([
		prismaClient.employeeProfile.findUnique({ where: { userId }, select: { allowances: true } }),
		prismaClient.employeeAllowance.findMany({
			where: { userId },
			orderBy: [{ type: "asc" }, { effectiveFrom: "desc" }, { id: "asc" }],
			select: { id: true, type: true, customName: true, amount: true, details: true, effectiveFrom: true, endMonth: true },
		}),
		prismaClient.bonus.findMany({
			where: { userId, month },
			orderBy: { id: "asc" },
			select: { id: true, kind: true, amount: true, month: true, note: true },
		}),
	]);

	return <AllowancesSection userId={userId} month={month} monthText={monthLabel(month)} prevMonth={shiftMonth(month, -1)} nextMonth={shiftMonth(month, 1)} general={profile?.allowances ?? 0} allowances={allowances} payments={payments} />;
}

export default withRole(["ADMIN", "HR_MANAGER"], page);
