import React, { Suspense } from "react";
import { HR_STAFF_ROLES } from "@/lib/hr-roles";
import prismaClient from "@/lib/prisma";
import { CalendarCheck } from "lucide-react";
import PageHeader from "@/components/PageHeader";
import AttendanceSheet, { type SheetRecords } from "./components/AttendanceSheet";
import DownloadPdfButton from "../components/DownloadPdfButton";
import { exportAttendanceSheetPdf, exportAttendanceSheetXlsx } from "../hrReportActions";
import { currentMonthDubai } from "@/lib/hr-dates";
import { getApprovedLeaveDays } from "@/lib/hr-leave-server";
import { withRole } from "@/lib/page-guard";
import { FiltersSkeleton, LoadingStatus, TableSkeleton } from "@/components/skeletons/parts";

async function page({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
	const params = await searchParams;
	const month = params.month && /^\d{4}-\d{2}$/.test(params.month) ? params.month : currentMonthDubai();

	// The strip shows at once; the month's records (3 queries, run together) stream the sheet in below it
	return (
		<div className='p-4 space-y-4'>
			<PageHeader icon={CalendarCheck} title='Attendance Sheet' description="Record daily sign-ins for every employee. Status is computed from each employee's scheduled start time." />
			<Suspense
				fallback={
					<LoadingStatus className='space-y-4'>
						<FiltersSkeleton fields={2} button={false} />
						<TableSkeleton rows={10} cols={9} footer={false} />
					</LoadingStatus>
				}>
				<AttendanceBody month={month} />
			</Suspense>
		</div>
	);
}

async function AttendanceBody({ month }: { month: string }) {
	const [users, monthRecords, leaveDays] = await Promise.all([
		prismaClient.user.findMany({
			where: { role: { in: HR_STAFF_ROLES } },
			select: {
				id: true,
				fullName: true,
				employeeProfile: { select: { workStartTime: true } },
			},
			orderBy: { fullName: "asc" },
		}),
		prismaClient.attendanceRecord.findMany({
			where: { date: { startsWith: month } },
			select: {
				userId: true,
				date: true,
				status: true,
				statusOverridden: true,
				arriveTime: true,
				lunchOutTime: true,
				lunchInTime: true,
				leaveTime: true,
				earlyLeaveReason: true,
				earlyLeaveNote: true,
			},
		}),
		getApprovedLeaveDays(month),
	]);

	const employees = users.map((u) => ({
		id: u.id,
		fullName: u.fullName,
		workStartTime: u.employeeProfile?.workStartTime ?? "09:00",
		hasProfile: !!u.employeeProfile,
	}));

	const records: SheetRecords = {};
	for (const r of monthRecords) {
		records[`${r.userId}|${r.date}`] = {
			status: r.status,
			statusOverridden: r.statusOverridden,
			arriveTime: r.arriveTime,
			lunchOutTime: r.lunchOutTime,
			lunchInTime: r.lunchInTime,
			leaveTime: r.leaveTime,
			earlyLeaveReason: r.earlyLeaveReason,
			earlyLeaveNote: r.earlyLeaveNote,
		};
	}

	return (
		<AttendanceSheet month={month} employees={employees} records={records} leaveDays={leaveDays}>
			<DownloadPdfButton getPdf={exportAttendanceSheetPdf.bind(null, month)} label='Export PDF' />
			<DownloadPdfButton getPdf={exportAttendanceSheetXlsx.bind(null, month)} label='Export Excel' />
		</AttendanceSheet>
	);
}

export default withRole(["ADMIN", "HR_MANAGER"], page);