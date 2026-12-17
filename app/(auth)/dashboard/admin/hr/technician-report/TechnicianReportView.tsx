import React, { Suspense } from "react";
import Link from "next/link";
import { ClipboardList } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LinkRow } from "@/components/ui/link-row";
import { requireHrAccess } from "@/lib/authz";
import { currentMonthDubai, todayYmdDubai } from "@/lib/hr-dates";
import { compileTechnicianReport, listTechnicians } from "@/lib/technician-report-server";
import { HOURS_NOTE, materialsText, visitDaysText, visitsText } from "@/lib/technician-report-files";
import { decimalHours, formatMinutes, monthName, PERIOD_MODES, type DetailedReport, type PeriodMode, type YearReport } from "@/lib/technician-report";
import PageHeader from "@/components/PageHeader";
import { EmptyRow } from "@/components/EmptyState";
import DownloadPdfButton from "../components/DownloadPdfButton";
import { exportTechnicianReportPdf, exportTechnicianReportXlsx } from "./actions";
import TechnicianReportForm, { type ReportFormValues } from "./TechnicianReportForm";
import { ReportBodySkeleton } from "@/components/skeletons/pages";
import { FiltersSkeleton } from "@/components/skeletons/parts";

type Params = { tech?: string; mode?: string; date?: string; month?: string; from?: string; to?: string; year?: string };

const aed = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function Stat({ label, value, hint, tone }: { label: string; value: React.ReactNode; hint?: string; tone?: string }) {
	return (
		<Card className='p-4'>
			<p className='text-xs text-gray-500'>{label}</p>
			<p className={`text-2xl font-bold ${tone ?? ""}`}>{value}</p>
			{hint && <p className='text-xs text-gray-500 mt-0.5'>{hint}</p>}
		</Card>
	);
}

function notTimed(open: number, long: number) {
	if (!open && !long) return null;
	return (
		<p className='text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2'>
			{open + long} {open + long === 1 ? "visit was" : "visits were"} not timed ({open} never ended, {long} longer than 12 h): counted as visits, but they add no hours.
		</p>
	);
}

function Detail({ report, complaintBase }: { report: DetailedReport; complaintBase: string | null }) {
	const { attendance: a, totals: t } = report;
	return (
		<>
			<div className='grid gap-3 grid-cols-2 lg:grid-cols-4'>
				<Stat label='Jobs worked' value={t.jobs} />
				<Stat label='Visits' value={t.visits} />
				<Stat label='Hours worked' value={formatMinutes(t.minutes)} hint='Overlaps counted once' />
				<Stat label='Days with visits' value={t.daysWithVisits} hint={`of ${a.calendarDays} calendar days`} />
			</div>
			<div>
				<h2 className='text-lg font-semibold mb-2'>Attendance</h2>
				<div className='grid grid-cols-2 lg:grid-cols-5 gap-3'>
					<Stat label='Days present' value={a.presentDays} tone='text-green-700' hint={a.lateDays ? `${a.lateDays} late` : undefined} />
					<Stat label='Days absent' value={a.absentDays} tone={a.absentDays ? "text-red-700" : ""} />
					<Stat label='Days on leave' value={a.leaveDays} hint='Approved, without an attendance entry' />
					<Stat label='No entry' value={a.noEntryDays} hint='Up to today, no entry and no leave' />
					<Stat label='Calendar days' value={a.calendarDays} />
				</div>
			</div>
			{notTimed(t.openVisits, t.longVisits)}

			<div>
				<h2 className='text-lg font-semibold mb-2'>Jobs worked ({t.jobs})</h2>
				<Card className='p-0 overflow-hidden'>
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>Job #</TableHead>
								<TableHead>Date(s)</TableHead>
								<TableHead>Building / apt</TableHead>
								<TableHead className='min-w-56'>Description</TableHead>
								<TableHead>Visits</TableHead>
								<TableHead className='text-right'>Time</TableHead>
								<TableHead>Status (now)</TableHead>
								<TableHead>Materials used</TableHead>
								<TableHead className='min-w-56'>Notes (responses)</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{report.jobs.length === 0 && <EmptyRow colSpan={9}>This technician has no recorded visits in this period.</EmptyRow>}
							{report.jobs.map((j) => (
								<LinkRow href={complaintBase ? `${complaintBase}/${j.complaintId}` : null} key={j.complaintId} className='align-top'>
									<TableCell className='font-medium'>
										{complaintBase ? (
											<Link href={`${complaintBase}/${j.complaintId}`} className='text-primary hover:underline'>
												#{j.complaintId}
											</Link>
										) : (
											`#${j.complaintId}`
										)}
									</TableCell>
									<TableCell className='whitespace-nowrap'>{visitDaysText(j.visitDays)}</TableCell>
									<TableCell translate='no'>
										{j.building}
										{j.isPrivate && <span className='ml-1 text-xs text-purple-700'>(private)</span>}
										<div className='text-xs text-gray-500'>Apt {j.apartment}</div>
									</TableCell>
									<TableCell className='whitespace-normal'>{j.description}</TableCell>
									<TableCell className='whitespace-nowrap'>{visitsText(j)}</TableCell>
									<TableCell className='text-right whitespace-nowrap'>{formatMinutes(j.minutes)}</TableCell>
									<TableCell>
										<span className={`text-xs px-2 py-0.5 rounded-full ${j.status === "Completed" ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-800"}`}>{j.status === "Completed" ? "Completed" : "In progress"}</span>
									</TableCell>
									<TableCell className='whitespace-normal text-sm' translate='no'>
										{j.materials.length ? materialsText(j) : "-"}
									</TableCell>
									<TableCell className='whitespace-normal text-sm' translate='no'>
										{j.notes || "-"}
									</TableCell>
								</LinkRow>
							))}
						</TableBody>
						{report.jobs.length > 0 && (
							<TableFooter>
								<TableRow>
									<TableCell colSpan={4} className='font-medium'>
										Total: {t.jobs} {t.jobs === 1 ? "job" : "jobs"}
									</TableCell>
									<TableCell className='font-medium'>{t.visits}</TableCell>
									<TableCell className='text-right font-medium whitespace-nowrap'>{formatMinutes(t.minutes)}</TableCell>
									<TableCell colSpan={3} />
								</TableRow>
							</TableFooter>
						)}
					</Table>
				</Card>
				<p className='text-xs text-gray-500 mt-2'>{HOURS_NOTE} Each row shows its own job&apos;s time; the total counts overlapping visits of different jobs once, so it can be a little less than the sum of the rows.</p>
			</div>

			<div>
				<h2 className='text-lg font-semibold mb-2'>Materials used</h2>
				<Card className='p-0 overflow-hidden'>
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>Item</TableHead>
								<TableHead>Total used</TableHead>
								<TableHead className='text-right'>Jobs</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{report.materials.length === 0 && <EmptyRow colSpan={3}>No materials were logged by this technician on these jobs in the period.</EmptyRow>}
							{report.materials.map((m) => (
								<TableRow key={m.itemName}>
									<TableCell translate='no'>{m.itemName}</TableCell>
									<TableCell>{m.text}</TableCell>
									<TableCell className='text-right'>{m.jobs}</TableCell>
								</TableRow>
							))}
						</TableBody>
					</Table>
				</Card>
			</div>
		</>
	);
}

function Year({ report }: { report: YearReport }) {
	const t = report.totals;
	return (
		<>
			<div className='grid gap-3 grid-cols-2 lg:grid-cols-4'>
				<Stat label='Jobs worked' value={t.jobs} hint='Each job once' />
				<Stat label='Visits' value={t.visits} />
				<Stat label='Hours worked' value={formatMinutes(t.minutes)} hint='Overlaps counted once' />
				<Stat label='Days with visits' value={t.daysWithVisits} />
			</div>
			{notTimed(t.openVisits, t.longVisits)}
			<Card className='p-0 overflow-hidden'>
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead>Month</TableHead>
							<TableHead className='text-right'>Jobs</TableHead>
							<TableHead className='text-right'>Visits</TableHead>
							<TableHead className='text-right'>Hours</TableHead>
							<TableHead className='text-right'>Days present</TableHead>
							<TableHead className='text-right'>Leave days</TableHead>
							<TableHead className='text-right'>Penalties</TableHead>
							<TableHead className='text-right'>Penalties (AED)</TableHead>
							<TableHead className='text-right'>Bonuses (AED)</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{report.months.map((m) => (
							<TableRow key={m.month}>
								<TableCell className='font-medium'>{monthName(m.month)}</TableCell>
								<TableCell className='text-right'>{m.jobs}</TableCell>
								<TableCell className='text-right'>{m.visits}</TableCell>
								<TableCell className='text-right'>{decimalHours(m.minutes).toFixed(2)}</TableCell>
								<TableCell className='text-right'>{m.daysPresent}</TableCell>
								<TableCell className='text-right'>{m.leaveDays}</TableCell>
								<TableCell className='text-right'>{m.penaltyCount}</TableCell>
								<TableCell className='text-right'>{aed(m.penaltyAmount)}</TableCell>
								<TableCell className='text-right'>{aed(m.bonusAmount)}</TableCell>
							</TableRow>
						))}
					</TableBody>
					<TableFooter>
						<TableRow>
							<TableCell className='font-medium'>Year total</TableCell>
							<TableCell className='text-right font-medium'>{t.jobs}</TableCell>
							<TableCell className='text-right font-medium'>{t.visits}</TableCell>
							<TableCell className='text-right font-medium'>{decimalHours(t.minutes).toFixed(2)}</TableCell>
							<TableCell className='text-right font-medium'>{t.daysPresent}</TableCell>
							<TableCell className='text-right font-medium'>{t.leaveDays}</TableCell>
							<TableCell className='text-right font-medium'>{t.penaltyCount}</TableCell>
							<TableCell className='text-right font-medium'>{aed(t.penaltyAmount)}</TableCell>
							<TableCell className='text-right font-medium'>{aed(t.bonusAmount)}</TableCell>
						</TableRow>
					</TableFooter>
				</Table>
			</Card>
			<p className='text-xs text-gray-500'>
				A job worked in two months counts in both month rows and once in the year total. Days present = attendance entries marked present or late; leave days = approved leave without an attendance entry. Penalties = deductions by
				payslip month; Bonuses = bonuses, incentives and overtime by payslip month. {HOURS_NOTE}
			</p>
		</>
	);
}

type ViewProps = { searchParams: Params; employeesBase: string; complaintBase: string | null };

/** Technician activity report for ADMIN and HR_MANAGER. Route access is enforced by the role layouts and each page's withRole. */
export default async function TechnicianReportView(props: ViewProps) {
	const actor = await requireHrAccess();
	return <TechnicianReportBody {...props} viewerName={actor?.name ?? null} />;
}

/** The page body for a viewer already checked by the caller (`viewerName` null = not allowed: the report is not compiled). */
export function TechnicianReportBody({ searchParams, employeesBase, complaintBase, viewerName }: ViewProps & { viewerName: string | null }) {
	const today = todayYmdDubai();
	const mode: PeriodMode = (PERIOD_MODES as readonly string[]).includes(searchParams.mode ?? "") ? (searchParams.mode as PeriodMode) : "MONTH";
	const thisYear = Number(today.slice(0, 4));
	const initial: ReportFormValues = {
		tech: searchParams.tech ?? "",
		mode,
		date: searchParams.date ?? today,
		month: searchParams.month ?? currentMonthDubai(),
		from: searchParams.from ?? `${today.slice(0, 8)}01`,
		to: searchParams.to ?? today,
		year: searchParams.year ?? String(thisYear),
	};
	const years = Array.from({ length: thisYear - 2025 + 1 }, (_, i) => thisYear - i);
	// A year typed into the URL joins the list only when it is a real year (?year=abc used to add "NaN"); the report itself refuses the rest
	const typedYear = /^\d{4}$/.test(initial.year) ? Number(initial.year) : null;
	if (typedYear !== null && typedYear >= 2000 && typedYear <= 2100 && !years.includes(typedYear)) years.push(typedYear);
	// The year box starts on this year when the URL's year is not one it can show
	if (!years.includes(Number(initial.year))) initial.year = String(thisYear);

	const input = { technicianId: searchParams.tech, mode, date: searchParams.date, month: searchParams.month, from: searchParams.from, to: searchParams.to, year: searchParams.year };

	// The strip needs no data. The form (technician list) and the compiled report are two independent parts: each streams in on its own
	return (
		<div className='p-4 space-y-4'>
			<PageHeader
				icon={ClipboardList}
				title='Technician Activity Report'
				description='What a technician did in a day, week, month or year, compiled from the jobs they worked, their visit times, notes, materials and attendance. Nothing is typed in; it is read from what the system already records.'
			/>

			<Suspense fallback={<FiltersSkeleton fields={5} />}>
				<TechnicianFormCard initial={initial} years={years} />
			</Suspense>

			{!searchParams.tech ? (
				<p className='text-sm text-gray-500'>Choose a technician and a period, then press Show report.</p>
			) : (
				<Suspense fallback={<ReportBodySkeleton tiles={0} rows={6} cols={5} />}>
					<TechnicianReportResult input={input} mode={mode} searchParams={searchParams} viewerName={viewerName} employeesBase={employeesBase} complaintBase={complaintBase} />
				</Suspense>
			)}
		</div>
	);
}

/** The filters card: waits only for the technician list. */
async function TechnicianFormCard({ initial, years }: { initial: ReportFormValues; years: number[] }) {
	const technicians = await listTechnicians();
	return (
		<Card className='p-4'>
			<TechnicianReportForm technicians={technicians} initial={initial} years={years} />
		</Card>
	);
}

/** The compiled report (the slow part): runs in parallel with the form card. */
async function TechnicianReportResult({ input, mode, searchParams, viewerName, employeesBase, complaintBase }: { input: Parameters<typeof compileTechnicianReport>[0]; mode: PeriodMode; searchParams: Params; viewerName: string | null; employeesBase: string; complaintBase: string | null }) {
	const compiled = viewerName ? await compileTechnicianReport(input, viewerName) : null;
	// What the download buttons send: only the parts the chosen period uses, so a stale value in the URL is never exported
	const exportInput = compiled?.ok
		? { technicianId: compiled.report.header.technicianId, mode, ...(mode === "DAY" || mode === "WEEK" ? { date: searchParams.date } : {}), ...(mode === "MONTH" ? { month: searchParams.month } : {}), ...(mode === "CUSTOM" ? { from: searchParams.from, to: searchParams.to } : {}), ...(mode === "YEAR" ? { year: searchParams.year } : {}) }
		: null;

	return (
		<>
			{compiled && !compiled.ok && <p className='text-sm text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2'>{compiled.message}</p>}
			{compiled?.ok && (
				<>
					<Card className='p-4 flex items-start justify-between flex-wrap gap-3'>
						<div className='grid grid-cols-1 sm:grid-cols-2 gap-x-10 gap-y-1 text-sm'>
							<div>
								<span className='text-gray-500'>Employee: </span>
								<Link href={`${employeesBase}/${compiled.report.header.technicianId}`} className='font-semibold text-primary hover:underline' translate='no'>
									{compiled.report.header.employeeName}
								</Link>
							</div>
							<div>
								<span className='text-gray-500'>Job title: </span>
								<span className='font-semibold'>{compiled.report.header.jobTitle}</span>
							</div>
							<div>
								<span className='text-gray-500'>Period: </span>
								<span className='font-semibold'>{compiled.report.header.periodLabel}</span>
							</div>
							<div>
								<span className='text-gray-500'>Generated: </span>
								<span className='font-semibold'>{compiled.report.header.generatedAt}</span> <span className='text-gray-500'>(Dubai time)</span>
							</div>
						</div>
						<div className='flex items-center gap-2'>
							<DownloadPdfButton getPdf={exportTechnicianReportPdf.bind(null, exportInput)} label='Download PDF' />
							<DownloadPdfButton getPdf={exportTechnicianReportXlsx.bind(null, exportInput)} label='Download Excel' />
						</div>
					</Card>
					{compiled.report.kind === "detail" ? <Detail report={compiled.report} complaintBase={complaintBase} /> : <Year report={compiled.report} />}
				</>
			)}
		</>
	);
}
