import React from "react";
import Link from "next/link";
import { BadgeDollarSign } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LinkRow } from "@/components/ui/link-row";
import { formatLeaveDate } from "@/lib/hr-leave";
import { LEAVE_SALARY_STATUSES, LEAVE_SALARY_STATUS_LABELS, LEAVE_SALARY_STATUS_STYLES, totalsOf } from "@/lib/hr-leave-salary";
import { getLeaveSalaryRows, getLeaveSalaryYears, parseLeaveSalaryFilter } from "@/lib/hr-leave-salary-server";
import DownloadPdfButton from "../components/DownloadPdfButton";
import { exportLeaveSalaryPdf, exportLeaveSalaryXlsx } from "../hrReportActions";

const aed = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Leave-salary records of every employee, filterable by year and status. Route access is enforced by the role layouts and each page's withRole. */
export default async function LeaveSalaryView({ searchParams, employeesBase }: { searchParams: { year?: string; status?: string }; employeesBase: string }) {
	const { year, status } = parseLeaveSalaryFilter(searchParams);
	const [rows, years] = await Promise.all([getLeaveSalaryRows({ year, status }), getLeaveSalaryYears()]);
	const totals = totalsOf(rows);
	const yearOptions = year && !years.includes(year) ? [year, ...years].sort((a, b) => b - a) : years;
	const exportFilter = { year, status };

	return (
		<div className='p-4 space-y-4'>
			<div className='p-6 bg-white rounded-sm border-t-4 border-primary'>
				<div className='flex items-center gap-2'>
					<BadgeDollarSign className='h-6 w-6 text-primary' />
					<h1 className='text-3xl font-bold'>Leave Salary</h1>
				</div>
				<p className='text-gray-600 mt-1'>Leave salary owed and paid to every employee, by year of leave. To add or change a record, open the employee&apos;s profile → Leave Salary tab.</p>
			</div>

			<div className='flex items-end justify-between flex-wrap gap-3'>
				<form method='get' className='flex items-end gap-2 flex-wrap'>
					<label className='text-sm space-y-1 block'>
						<span className='text-gray-600'>Year</span>
						<select name='year' defaultValue={year ?? ""} className='block h-9 rounded-md border border-input bg-white px-3 text-sm'>
							<option value=''>All years</option>
							{yearOptions.map((y) => (
								<option key={y} value={y}>
									{y}
								</option>
							))}
						</select>
					</label>
					<label className='text-sm space-y-1 block'>
						<span className='text-gray-600'>Status</span>
						<select name='status' defaultValue={status ?? ""} className='block h-9 rounded-md border border-input bg-white px-3 text-sm'>
							<option value=''>All statuses</option>
							{LEAVE_SALARY_STATUSES.map((s) => (
								<option key={s} value={s}>
									{LEAVE_SALARY_STATUS_LABELS[s]}
								</option>
							))}
						</select>
					</label>
					<Button type='submit' size='sm'>
						Filter
					</Button>
					{(year || status) && (
						<Button variant='ghost' size='sm' asChild>
							<Link href='?'>Clear</Link>
						</Button>
					)}
				</form>
				<div className='flex items-center gap-2'>
					<DownloadPdfButton getPdf={exportLeaveSalaryPdf.bind(null, exportFilter)} label='Export PDF' />
					<DownloadPdfButton getPdf={exportLeaveSalaryXlsx.bind(null, exportFilter)} label='Export Excel' />
				</div>
			</div>

			<div className='grid grid-cols-2 lg:grid-cols-4 gap-3'>
				<Card className='p-4'>
					<p className='text-xs text-gray-500'>Records</p>
					<p className='text-xl font-semibold'>{totals.count}</p>
				</Card>
				<Card className='p-4'>
					<p className='text-xs text-gray-500'>Total due</p>
					<p className='text-xl font-semibold'>AED {aed(totals.due)}</p>
				</Card>
				<Card className='p-4'>
					<p className='text-xs text-gray-500'>Paid</p>
					<p className='text-xl font-semibold text-green-700'>AED {aed(totals.paid)}</p>
				</Card>
				<Card className={`p-4 ${totals.outstanding > 0 ? "border-amber-300 bg-amber-50/50" : ""}`}>
					<p className='text-xs text-gray-500'>Unpaid / arrears total</p>
					<p className={`text-xl font-bold ${totals.outstanding > 0 ? "text-amber-700" : ""}`}>AED {aed(totals.outstanding)}</p>
				</Card>
			</div>

			<Card className='p-0 overflow-x-auto'>
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead>Employee</TableHead>
							<TableHead>Year</TableHead>
							<TableHead className='text-right'>Days</TableHead>
							<TableHead className='text-right'>Daily rate</TableHead>
							<TableHead className='text-right'>Leave salary</TableHead>
							<TableHead className='text-right'>Arrears</TableHead>
							<TableHead className='text-right'>Total due</TableHead>
							<TableHead className='text-right'>Paid</TableHead>
							<TableHead className='text-right'>Unpaid</TableHead>
							<TableHead>Payment date</TableHead>
							<TableHead>Status</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{rows.length === 0 && (
							<TableRow>
								<TableCell colSpan={11} className='text-center text-sm text-gray-500 py-6'>
									No leave salary records match.
								</TableCell>
							</TableRow>
						)}
						{rows.map((r) => (
							<LinkRow href={`${employeesBase}/${r.userId}/leave-salary`} key={r.id}>
								<TableCell>
									<Link href={`${employeesBase}/${r.userId}/leave-salary`} className='text-primary hover:underline font-medium'>
										{r.fullName}
									</Link>
									<div className='text-xs text-gray-500'>@{r.username}</div>
								</TableCell>
								<TableCell className='font-medium'>{r.entitlementYear}</TableCell>
								<TableCell className='text-right'>{r.leaveDays}</TableCell>
								<TableCell className='text-right'>{aed(r.dailyRate)}</TableCell>
								<TableCell className='text-right'>{aed(r.amount)}</TableCell>
								<TableCell className='text-right'>
									{r.arrearsAmount > 0 || r.arrearsDays > 0 ? (
										<>
											{aed(r.arrearsAmount)}
											<div className='text-xs text-gray-500'>{r.arrearsDays} days</div>
										</>
									) : (
										"-"
									)}
								</TableCell>
								<TableCell className='text-right font-medium'>{aed(r.due)}</TableCell>
								<TableCell className='text-right text-green-700'>{aed(r.paidAmount)}</TableCell>
								<TableCell className={`text-right font-medium ${r.outstanding > 0 ? "text-amber-700" : ""}`}>{aed(r.outstanding)}</TableCell>
								<TableCell className='whitespace-nowrap'>{r.paymentDate ? formatLeaveDate(r.paymentDate) : "-"}</TableCell>
								<TableCell>
									<span className={`text-xs font-medium px-2 py-0.5 rounded-full whitespace-nowrap ${LEAVE_SALARY_STATUS_STYLES[r.status]}`}>{LEAVE_SALARY_STATUS_LABELS[r.status]}</span>
								</TableCell>
							</LinkRow>
						))}
					</TableBody>
					{rows.length > 0 && (
						<TableFooter>
							<TableRow className='font-bold'>
								<TableCell>Total ({rows.length})</TableCell>
								<TableCell />
								<TableCell className='text-right'>{totals.days}</TableCell>
								<TableCell />
								<TableCell className='text-right'>{aed(totals.amount)}</TableCell>
								<TableCell className='text-right'>{aed(totals.arrearsAmount)}</TableCell>
								<TableCell className='text-right'>{aed(totals.due)}</TableCell>
								<TableCell className='text-right text-green-700'>{aed(totals.paid)}</TableCell>
								<TableCell className='text-right text-amber-700'>{aed(totals.outstanding)}</TableCell>
								<TableCell colSpan={2} />
							</TableRow>
						</TableFooter>
					)}
				</Table>
			</Card>
		</div>
	);
}
