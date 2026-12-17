"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import AttendanceDayDialog, { type AttendanceCellRecord } from "./AttendanceDayDialog";
import { daysInMonth, shiftMonth, monthLabel, todayYmdDubai } from "@/lib/hr-dates";
import { ATTENDANCE_TEXT } from "@/lib/hr-attendance-labels";
import { useLanguage } from "@/hooks/use-language";

export interface SheetEmployee {
	id: number;
	fullName: string;
	workStartTime: string;
	hasProfile: boolean;
}

export type SheetRecords = Record<string, AttendanceCellRecord>; // key: `${userId}|${date}`

const STATUS_CHIP_STYLES: Record<string, string> = {
	PRESENT: "bg-green-100 text-green-800",
	LATE: "bg-amber-100 text-amber-800",
	ABSENT: "bg-red-100 text-red-800",
};

const LEAVE_CHIP_STYLE = "bg-sky-100 text-sky-800";

export default function AttendanceSheet({
	month,
	employees,
	records,
	leaveDays = {},
	children,
}: {
	month: string;
	employees: SheetEmployee[];
	records: SheetRecords;
	/** Approved leave, keyed `${userId}|${date}` → leave type. */
	leaveDays?: Record<string, string>;
	children?: React.ReactNode;
}) {
	const [dialogOpen, setDialogOpen] = useState(false);
	const [selected, setSelected] = useState<{ employee: SheetEmployee; date: string } | null>(null);
	const t = ATTENDANCE_TEXT[useLanguage()];

	const days = daysInMonth(month);
	const today = todayYmdDubai();
	const profileless = employees.filter((e) => !e.hasProfile);

	const openCell = (employee: SheetEmployee, date: string) => {
		setSelected({ employee, date });
		setDialogOpen(true);
	};

	const isWeekend = (date: string) => {
		const day = new Date(`${date}T00:00:00`).getDay();
		return day === 0 || day === 6; // Sun / Sat
	};

	return (
		<div className='space-y-4'>
			<Card className='p-4 flex-row flex-wrap items-center justify-between gap-3'>
				<div className='flex items-center gap-2'>
					<Button variant='outline' size='sm' asChild>
						<Link href={`?month=${shiftMonth(month, -1)}`}>
							<ChevronLeft className='w-4 h-4' />
						</Link>
					</Button>
					<span className='text-lg font-semibold min-w-40 text-center'>{monthLabel(month)}</span>
					<Button variant='outline' size='sm' asChild>
						<Link href={`?month=${shiftMonth(month, 1)}`}>
							<ChevronRight className='w-4 h-4' />
						</Link>
					</Button>
				</div>
				<div className='flex items-center gap-3'>
					<div translate='no' className='notranslate flex items-center gap-2 text-xs text-gray-600'>
						{(["PRESENT", "LATE", "ABSENT"] as const).map((status) => (
							<React.Fragment key={status}>
								<span className={`inline-flex w-5 h-5 items-center justify-center rounded font-bold ${STATUS_CHIP_STYLES[status]}`}>{t.chip[status]}</span> {t.status[status]}
							</React.Fragment>
						))}
						<span className={`inline-flex w-5 h-5 items-center justify-center rounded font-bold ${LEAVE_CHIP_STYLE}`}>{t.leaveChip}</span> {t.onLeave}
					</div>
					{children}
				</div>
			</Card>

			{profileless.length > 0 && (
				<div className='flex items-start gap-2 text-sm bg-amber-50 border border-amber-200 text-amber-800 rounded-md p-3'>
					<AlertTriangle className='w-4 h-4 mt-0.5 shrink-0' />
					<span>
						No HR profile (using default 09:00 start): {profileless.map((e) => e.fullName).join(", ")}. Set their work start time in the employee&apos;s HR Profile tab.
					</span>
				</div>
			)}

			<Card className='p-0 overflow-hidden'>
				<div className='overflow-x-auto'>
				<table className='text-xs border-collapse w-full'>
					<thead>
						<tr>
							<th className='sticky left-0 bg-gray-100 text-left px-3 py-2 font-semibold text-gray-700 min-w-40 z-10 border-b'>Employee</th>
							{days.map((date) => {
								const dayNum = Number(date.slice(8));
								return (
									<th key={date} className={`px-1 py-2 font-medium text-gray-500 border-b min-w-8 ${isWeekend(date) ? "bg-blue-50/60" : "bg-gray-50"} ${date === today ? "bg-primary/10 text-primary" : ""}`}>
										{dayNum}
									</th>
								);
							})}
						</tr>
					</thead>
					<tbody>
						{employees.map((employee) => (
							<tr key={employee.id} className='border-b last:border-b-0'>
								<td className='sticky left-0 bg-white px-3 py-1.5 font-medium text-gray-800 whitespace-nowrap z-10 border-r'>{employee.fullName}</td>
								{days.map((date) => {
									const record = records[`${employee.id}|${date}`];
									const leaveType = leaveDays[`${employee.id}|${date}`];
									// A recorded attendance entry wins; otherwise approved leave shows as V
									const chipStyle = record ? STATUS_CHIP_STYLES[record.status] : leaveType ? LEAVE_CHIP_STYLE : null;
									return (
										<td key={date} className={`text-center p-0.5 ${isWeekend(date) ? "bg-blue-50/40" : ""}`}>
											<button
												type='button'
												onClick={() => openCell(employee, date)}
												translate='no'
												title={
													record
														? `${t.status[record.status] ?? record.status}${record.earlyLeaveReason ? ` · ${t.earlyLeave}: ${t.reason[record.earlyLeaveReason] ?? record.earlyLeaveReason}` : ""}`
														: leaveType
															? `${t.onLeave} (${t.leaveType[leaveType] ?? leaveType})`
															: t.noEntry
												}
												className={`notranslate w-7 h-7 rounded text-[11px] font-bold inline-flex items-center justify-center transition-colors cursor-pointer ${
													chipStyle ?? "text-gray-300 hover:bg-gray-100"
												} ${record?.earlyLeaveReason ? "ring-2 ring-purple-300" : ""}`}>
												{record ? t.chip[record.status] ?? record.status : leaveType ? t.leaveChip : "·"}
											</button>
										</td>
									);
								})}
							</tr>
						))}
					</tbody>
				</table>
				</div>
			</Card>
			<p className='text-xs text-gray-500'>
				Click any cell to record the day. A purple ring marks days with an early leave. Every 3rd &quot;Other&quot; early leave in a month automatically deducts 2 days of basic salary.
			</p>

			<AttendanceDayDialog
				open={dialogOpen}
				onOpenChange={setDialogOpen}
				employee={selected?.employee ?? null}
				date={selected?.date ?? null}
				record={selected ? records[`${selected.employee.id}|${selected.date}`] ?? null : null}
			/>
		</div>
	);
}
