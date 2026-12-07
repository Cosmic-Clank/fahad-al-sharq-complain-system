"use server";

import prismaClient from "@/lib/prisma";
import { requireRole } from "@/lib/authz";
import { monthLabel } from "@/lib/hr-dates";
import { chargeFigures, chargeTotals, type ChargeTotals } from "@/lib/private-charge";
import { buildEarningsWorkbook, workbookToBase64, XLSX_MIME, type EarningsXlsxRow } from "@/lib/xlsx-reports";
import type { PdfResult } from "@/app/(auth)/dashboard/admin/hr/hrReportActions";
import { LINKED_BUILDING, linkedBuildingName } from "@/lib/building-link";

const MONTH = /^\d{4}-\d{2}$/;
const DUBAI_OFFSET_MS = 4 * 60 * 60 * 1000;

const dubaiYmd = (d: Date) => new Date(d.getTime() + DUBAI_OFFSET_MS).toISOString().slice(0, 10);

export interface EarningsRow extends EarningsXlsxRow {
	/** "YYYY-MM" of jobDate */
	month: string;
}

export interface EarningsReport {
	/** newest first. labour/vat cover the jobs that have a VAT breakdown, withoutVat the older amounts that have none, total = all (VAT-inclusive) */
	months: { month: string; jobs: number; charged: number; labour: number; vat: number; withoutVat: { jobs: number; total: number }; total: number }[];
	month: string;
	rows: EarningsRow[];
	/** VAT-inclusive total of the month (= totals.total) */
	total: number;
	/** this month: labour + VAT of the jobs with a breakdown, and the older amounts without one */
	totals: ChargeTotals;
	/** completed jobs in this month that have no amount yet */
	missing: number;
	allTimeTotal: number;
	allTimeTotals: ChargeTotals;
}

/**
 * Every private complaint as a job. A job belongs to the month it was completed
 * (end of its latest work session, Dubai time); jobs not completed yet count in
 * the month they were filed.
 */
async function loadPrivateJobs(): Promise<EarningsRow[]> {
	const complaints = await prismaClient.complaint.findMany({
		where: { isPrivate: true },
		select: {
			id: true,
			customerName: true,
			buildingName: true,
			building: LINKED_BUILDING,
			apartmentNumber: true,
			createdAt: true,
			chargedAmount: true,
			chargedVatRate: true,
			chargedVatAmount: true,
			// latest session decides the status (same rule as the complaint lists)
			workTimes: { select: { endTime: true }, orderBy: [{ date: "desc" }, { id: "desc" }], take: 1 },
		},
	});

	return complaints
		.map((c) => {
			const latest = c.workTimes[0];
			const status = !latest ? "Incomplete" : latest.endTime ? "Completed" : "In Progress";
			const jobDate = dubaiYmd(latest?.endTime ?? c.createdAt);
			return {
				complaintId: c.id,
				jobDate,
				month: jobDate.slice(0, 7),
				status,
				customerName: c.customerName,
				buildingName: linkedBuildingName(c), // current name; "" = no building
				apartmentNumber: c.apartmentNumber,
				// total = chargedAmount (VAT-inclusive); labour / VAT are null for amounts recorded before VAT existed
				...chargeFigures(c.chargedAmount, c.chargedVatRate, c.chargedVatAmount),
			};
		})
		.sort((a, b) => b.jobDate.localeCompare(a.jobDate) || b.complaintId - a.complaintId);
}

export async function getPrivateEarnings(month: string): Promise<EarningsReport | null> {
	if (!(await requireRole(["ADMIN"]))) return null;
	const jobs = await loadPrivateJobs();

	const byMonth = new Map<string, EarningsRow[]>();
	for (const j of jobs) {
		const list = byMonth.get(j.month) ?? [];
		list.push(j);
		byMonth.set(j.month, list);
	}

	const rows = MONTH.test(month) ? jobs.filter((j) => j.month === month) : [];
	const totals = chargeTotals(rows);
	const allTimeTotals = chargeTotals(jobs);
	return {
		months: [...byMonth.entries()]
			.sort((a, b) => b[0].localeCompare(a[0]))
			.map(([m, list]) => {
				const t = chargeTotals(list);
				return {
					month: m,
					jobs: list.length,
					charged: list.filter((j) => j.total !== null).length,
					labour: t.withVat.labour,
					vat: t.withVat.vat,
					withoutVat: t.withoutVat,
					total: t.total,
				};
			}),
		month,
		rows,
		total: totals.total,
		totals,
		missing: rows.filter((r) => r.status === "Completed" && r.total === null).length,
		allTimeTotal: allTimeTotals.total,
		allTimeTotals,
	};
}

/** Excel of one month's private jobs, or of all jobs when month is "all". */
export async function exportPrivateEarningsXlsx(month: string): Promise<PdfResult> {
	if (!(await requireRole(["ADMIN"]))) return { success: false, message: "Not authorized to export reports." };
	const all = month === "all";
	if (!all && !MONTH.test(month)) return { success: false, message: "Invalid month." };
	const jobs = await loadPrivateJobs();
	const rows = all ? jobs : jobs.filter((j) => j.month === month);
	const wb = buildEarningsWorkbook(rows, all ? "All private jobs" : monthLabel(month));
	return { success: true, fileName: `private-earnings-${all ? "all" : month}.xlsx`, base64: await workbookToBase64(wb), mime: XLSX_MIME };
}
