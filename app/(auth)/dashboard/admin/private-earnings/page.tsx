import React, { Suspense } from "react";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LinkRow } from "@/components/ui/link-row";
import { Banknote } from "lucide-react";
import { withRole } from "@/lib/page-guard";
import { currentMonthDubai, monthLabel } from "@/lib/hr-dates";
import PageHeader from "@/components/PageHeader";
import DownloadPdfButton from "../hr/components/DownloadPdfButton";
import type { ChargeTotals } from "@/lib/private-charge";
import { exportPrivateEarningsXlsx, getPrivateEarnings } from "./actions";
import { ReportBodySkeleton } from "@/components/skeletons/pages";

const aed = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const STATUS_STYLE: Record<string, string> = {
	Completed: "bg-green-100 text-green-800",
	"In Progress": "bg-amber-100 text-amber-800",
	Incomplete: "bg-red-100 text-red-800",
};

/** Under a total card: labour + VAT of the jobs that have a breakdown, and a note for older amounts that have none. */
function Breakdown({ totals }: { totals: ChargeTotals }) {
	return (
		<div className='mt-1 text-xs text-gray-600 space-y-0.5'>
			<p>
				Labour {aed(totals.withVat.labour)} + VAT {aed(totals.withVat.vat)}
				{totals.withVat.jobs > 0 ? ` = ${aed(totals.withVat.total)}` : ""}
			</p>
			{totals.withoutVat.jobs > 0 && (
				<p className='text-amber-700'>
					+ {aed(totals.withoutVat.total)} from {totals.withoutVat.jobs} older job{totals.withoutVat.jobs === 1 ? "" : "s"} without a VAT breakdown
				</p>
			)}
		</div>
	);
}

async function PrivateEarningsPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
	const sp = await searchParams;
	const month = sp.month && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : currentMonthDubai();

	return (
		<div className='p-4 space-y-4'>
			<PageHeader
				icon={Banknote}
				title='Private Job Earnings'
				description="What each private job was charged, shown as labour / work value + VAT (5%) = total, by month. A job counts in the month it was completed (or filed, if not completed yet). Enter the amount, and whether it includes VAT, on the private complaint's page."
			/>

			<Card className='p-4'>
				<form method='get' className='flex flex-wrap items-end gap-3'>
					<div className='space-y-1'>
						<label htmlFor='month' className='text-xs font-medium text-gray-600 block'>
							Month
						</label>
						<input id='month' name='month' type='month' defaultValue={month} className='h-9 rounded-md border border-input bg-white px-3 text-sm' />
					</div>
					<Button type='submit' size='sm'>
						Show
					</Button>
					<div className='ml-auto flex gap-2'>
						<DownloadPdfButton getPdf={exportPrivateEarningsXlsx.bind(null, month)} label={`Excel - ${monthLabel(month)}`} />
						<DownloadPdfButton getPdf={exportPrivateEarningsXlsx.bind(null, "all")} label='Excel - all jobs' />
					</div>
				</form>
			</Card>

			{/* The strip and the month picker need no data; the figures stream in below them */}
			<Suspense fallback={<ReportBodySkeleton tiles={3} rows={6} cols={8} />}>
				<PrivateEarningsBody month={month} />
			</Suspense>
		</div>
	);
}

async function PrivateEarningsBody({ month }: { month: string }) {
	const report = await getPrivateEarnings(month);
	if (!report) return null;

	return (
		<>
			<div className='grid gap-3 sm:grid-cols-3'>
				<Card className='p-4'>
					<p className='text-xs text-gray-500'>Earned (with VAT) · {monthLabel(month)}</p>
					<p className='text-2xl font-bold text-green-700' data-testid='month-total'>AED {aed(report.total)}</p>
						<Breakdown totals={report.totals} />
				</Card>
				<Card className='p-4'>
					<p className='text-xs text-gray-500'>Jobs · {monthLabel(month)}</p>
					<p className='text-2xl font-bold'>{report.rows.length}</p>
					{report.missing > 0 && <p className='text-xs text-amber-700'>{report.missing} completed without an amount</p>}
				</Card>
				<Card className='p-4'>
					<p className='text-xs text-gray-500'>Earned (with VAT) · all time</p>
					<p className='text-2xl font-bold'>AED {aed(report.allTimeTotal)}</p>
						<Breakdown totals={report.allTimeTotals} />
				</Card>
			</div>

			<Card className='p-0 overflow-hidden'>
				<div className='px-4 py-3 bg-gray-50 border-b font-semibold'>Jobs in {monthLabel(month)}</div>
				{report.rows.length === 0 ? (
					<p className='p-6 text-center text-sm text-gray-500'>No private jobs in this month.</p>
				) : (
					<div className='overflow-x-auto'>
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>Complaint</TableHead>
									<TableHead>Job Date</TableHead>
									<TableHead>Status</TableHead>
									<TableHead>Customer</TableHead>
									<TableHead>Building / Apt</TableHead>
									<TableHead className='text-right'>Labour (AED)</TableHead>
										<TableHead className='text-right'>VAT (AED)</TableHead>
										<TableHead className='text-right'>Total (AED)</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{report.rows.map((r) => (
									<LinkRow href={`/dashboard/admin/complaint/${r.complaintId}`} key={r.complaintId}>
										<TableCell>
											<Link href={`/dashboard/admin/complaint/${r.complaintId}`} className='font-medium text-primary hover:underline'>
												#{r.complaintId}
											</Link>
										</TableCell>
										<TableCell className='whitespace-nowrap'>{r.jobDate}</TableCell>
										<TableCell>
											<Badge className={`${STATUS_STYLE[r.status] ?? ""} hover:opacity-100`}>{r.status}</Badge>
										</TableCell>
										<TableCell>{r.customerName}</TableCell>
										<TableCell className='text-sm'>
											{r.buildingName || "No building"} · {r.apartmentNumber}
										</TableCell>
										{r.total === null ? (
											<TableCell colSpan={3} className='text-right'>
												<Link href={`/dashboard/admin/complaint/${r.complaintId}`} className='text-xs text-amber-700 hover:underline'>
													Not entered
												</Link>
											</TableCell>
										) : (
											<>
												<TableCell className='text-right'>{r.labour !== null ? aed(r.labour) : <span className='text-gray-400'>-</span>}</TableCell>
												<TableCell className='text-right'>{r.vat !== null ? `${aed(r.vat)} (${r.vatRate}%)` : <span className='text-gray-400'>-</span>}</TableCell>
												<TableCell className='text-right font-medium'>{aed(r.total)}</TableCell>
											</>
										)}
									</LinkRow>
								))}
									{report.totals.withoutVat.jobs === 0 ? (
										<TableRow className='bg-gray-50'>
											<TableCell colSpan={5} className='font-semibold'>
												Total earned · {monthLabel(month)}
											</TableCell>
											<TableCell className='text-right font-bold'>{aed(report.totals.withVat.labour)}</TableCell>
											<TableCell className='text-right font-bold'>{aed(report.totals.withVat.vat)}</TableCell>
											<TableCell className='text-right font-bold text-green-700'>{aed(report.total)}</TableCell>
										</TableRow>
									) : (
										<>
											<TableRow className='bg-gray-50'>
												<TableCell colSpan={5} className='font-medium'>
													Jobs with a VAT breakdown ({report.totals.withVat.jobs})
												</TableCell>
												<TableCell className='text-right font-medium'>{aed(report.totals.withVat.labour)}</TableCell>
												<TableCell className='text-right font-medium'>{aed(report.totals.withVat.vat)}</TableCell>
												<TableCell className='text-right font-medium'>{aed(report.totals.withVat.total)}</TableCell>
											</TableRow>
											<TableRow className='bg-amber-50'>
												<TableCell colSpan={5} className='font-medium text-amber-800'>
													Jobs without a VAT breakdown ({report.totals.withoutVat.jobs}), recorded before VAT was added
												</TableCell>
												<TableCell className='text-right text-gray-400'>-</TableCell>
												<TableCell className='text-right text-gray-400'>-</TableCell>
												<TableCell className='text-right font-medium text-amber-800'>{aed(report.totals.withoutVat.total)}</TableCell>
											</TableRow>
											<TableRow className='bg-gray-50'>
												<TableCell colSpan={5} className='font-semibold'>
													Total earned (with VAT) · {monthLabel(month)}
												</TableCell>
												<TableCell colSpan={2} />
												<TableCell className='text-right font-bold text-green-700'>{aed(report.total)}</TableCell>
											</TableRow>
										</>
									)}
							</TableBody>
						</Table>
					</div>
				)}
			</Card>

			{report.months.length > 0 && (
				<Card className='p-0 overflow-hidden'>
					<div className='px-4 py-3 bg-gray-50 border-b font-semibold'>By month</div>
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>Month</TableHead>
								<TableHead className='text-right'>Jobs</TableHead>
								<TableHead className='text-right'>With amount</TableHead>
								<TableHead className='text-right'>Labour (AED)</TableHead>
									<TableHead className='text-right'>VAT (AED)</TableHead>
									<TableHead className='text-right'>Without VAT breakdown (AED)</TableHead>
									<TableHead className='text-right'>Total (AED)</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{report.months.map((m) => (
								<LinkRow href={`/dashboard/admin/private-earnings?month=${m.month}`} key={m.month} className={m.month === month ? "bg-primary/5" : undefined}>
									<TableCell>
										<Link href={`/dashboard/admin/private-earnings?month=${m.month}`} className='hover:underline'>
											{monthLabel(m.month)}
										</Link>
									</TableCell>
									<TableCell className='text-right'>{m.jobs}</TableCell>
									<TableCell className='text-right'>{m.charged}</TableCell>
									<TableCell className='text-right'>{aed(m.labour)}</TableCell>
										<TableCell className='text-right'>{aed(m.vat)}</TableCell>
										<TableCell className='text-right'>{m.withoutVat.jobs > 0 ? `${aed(m.withoutVat.total)} (${m.withoutVat.jobs})` : <span className='text-gray-400'>-</span>}</TableCell>
										<TableCell className='text-right font-medium'>{aed(m.total)}</TableCell>
								</LinkRow>
							))}
						</TableBody>
					</Table>
				</Card>
			)}
		</>
	);
}

export default withRole(["ADMIN"], PrivateEarningsPage);
