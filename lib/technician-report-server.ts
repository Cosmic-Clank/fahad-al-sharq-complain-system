// Technician activity report — the database side (server only). Read-only: nothing here writes.
// Everything is compiled from data the system already records; see docs/ARCHITECTURE.md → "Technician activity report".
//
// Queries are batched per report (a fixed number, never one per job): visits, then in parallel the jobs, responses, materials,
// attendance and leave. A busy technician's month is ~10 queries.
import prismaClient from "./prisma";
import { LINKED_BUILDING, linkedBuildingName } from "./building-link";
import { formatQty, unitRef, UNIT_SELECT, type UnitSource } from "./inventory-units";
import { leaveDates } from "./hr-leave";
import { dubaiTodayYmd } from "./request-date-range";
import {
	classifyVisit,
	DESCRIPTION_MAX_CHARS,
	dmy,
	dubaiYmd,
	JOB_TITLE_FALLBACK,
	mergeCountedVisits,
	NOTE_MAX_CHARS,
	reportInputSchema,
	resolvePeriod,
	sumAed,
	toMinutes,
	trimText,
	type AttendanceFigures,
	type DetailedReport,
	type JobRow,
	type MaterialTotal,
	type MaterialUse,
	type ReportHeader,
	type ReportPeriod,
	type TechnicianReport,
	type Visit,
	type YearMonthRow,
	type YearReport,
} from "./technician-report";

export interface TechnicianInfo {
	id: number;
	fullName: string;
	/** From the HR profile; null = none */
	jobTitle?: string | null;
}

/** The technician (an EMPLOYEE account), or null when the id is not one. */
export async function loadTechnician(id: number): Promise<TechnicianInfo | null> {
	const user = await prismaClient.user.findFirst({ where: { id, role: "EMPLOYEE" }, select: { id: true, fullName: true, employeeProfile: { select: { jobTitle: true } } } });
	return user ? { id: user.id, fullName: user.fullName, jobTitle: user.employeeProfile?.jobTitle ?? null } : null;
}

/** Technicians for the picker. */
export function listTechnicians(): Promise<TechnicianInfo[]> {
	return prismaClient.user.findMany({ where: { role: "EMPLOYEE" }, select: { id: true, fullName: true }, orderBy: { fullName: "asc" } });
}

function header(tech: TechnicianInfo, period: ReportPeriod, generatedBy: string, now: Date): ReportHeader {
	const ymd = dubaiYmd(now);
	const hm = new Date(now.getTime() + 4 * 3_600_000).toISOString().slice(11, 16);
	return {
		technicianId: tech.id,
		employeeName: tech.fullName,
		jobTitle: tech.jobTitle?.trim() || JOB_TITLE_FALLBACK,
		mode: period.mode,
		periodLabel: period.label,
		from: period.from,
		to: period.to,
		generatedAt: `${dmy(ymd)}, ${hm}`,
		generatedBy,
	};
}

type Rec = { date: string; status: "PRESENT" | "ABSENT" | "LATE" };

/** Approved-leave dates (clipped to the range) of one technician. */
async function approvedLeaveDates(userId: number, from: string, to: string): Promise<Set<string>> {
	const leaves = await prismaClient.leaveRequest.findMany({
		where: { userId, status: "APPROVED", startDate: { lte: to }, endDate: { gte: from } },
		select: { startDate: true, endDate: true },
	});
	const set = new Set<string>();
	for (const l of leaves) for (const d of leaveDates(l.startDate, l.endDate)) if (d >= from && d <= to) set.add(d);
	return set;
}

function attendanceRecords(userId: number, from: string, to: string): Promise<Rec[]> {
	return prismaClient.attendanceRecord.findMany({ where: { userId, date: { gte: from, lte: to } }, select: { date: true, status: true } });
}

/**
 * Attendance figures for a stretch of days. An attendance entry wins over approved leave on the same day (the attendance sheet
 * does the same); a day with neither, up to today, is "no entry".
 */
export function attendanceFigures(from: string, to: string, calendarDays: number, records: Rec[], leave: Set<string>, today: string): AttendanceFigures {
	const byDate = new Map(records.map((r) => [r.date, r.status]));
	let presentDays = 0;
	let lateDays = 0;
	let absentDays = 0;
	for (const s of byDate.values()) {
		if (s === "ABSENT") absentDays++;
		else {
			presentDays++;
			if (s === "LATE") lateDays++;
		}
	}
	let leaveDays = 0;
	for (const d of leave) if (!byDate.has(d)) leaveDays++;
	// Days up to today (or the end of the period) with neither an entry nor leave
	const lastDay = to < today ? to : today;
	let noEntryDays = 0;
	if (lastDay >= from) {
		const total = Math.round((Date.parse(`${lastDay}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
		for (let i = 0; i < total; i++) {
			const d = new Date(Date.parse(`${from}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);
			if (!byDate.has(d) && !leave.has(d)) noEntryDays++;
		}
	}
	return { calendarDays, presentDays, lateDays, absentDays, leaveDays, noEntryDays };
}

// ───────────────────────────── day / week / month / custom ─────────────────────────────

async function detailedReport(tech: TechnicianInfo, period: ReportPeriod, generatedBy: string, now: Date): Promise<DetailedReport> {
	const visitRows = await prismaClient.workTimes.findMany({
		where: { userId: tech.id, startTime: { gte: period.start, lte: period.end } },
		select: { complaintId: true, startTime: true, endTime: true },
		orderBy: [{ startTime: "asc" }, { id: "asc" }],
	});
	const visits: Visit[] = visitRows.map((v) => ({ complaintId: v.complaintId, start: v.startTime, end: v.endTime }));
	const complaintIds = [...new Set(visits.map((v) => v.complaintId))];

	const [complaints, responses, usages, records, leave] = await Promise.all([
		complaintIds.length
			? prismaClient.complaint.findMany({
					where: { id: { in: complaintIds } },
					select: {
						id: true,
						apartmentNumber: true,
						description: true,
						isPrivate: true,
						buildingName: true,
						building: LINKED_BUILDING,
						// every technician's visits, newest last: the status is the one the complaint lists show (the latest visit has an end)
						workTimes: { select: { endTime: true }, orderBy: [{ date: "asc" }, { id: "asc" }] },
					},
				})
			: [],
		complaintIds.length
			? prismaClient.complaintResponse.findMany({
					where: { responderId: tech.id, complaintId: { in: complaintIds }, createdAt: { gte: period.start, lte: period.end } },
					select: { complaintId: true, response: true, createdAt: true },
					orderBy: [{ createdAt: "asc" }, { id: "asc" }],
				})
			: [],
		complaintIds.length
			? prismaClient.complaintInventoryUsage.findMany({
					where: { employeeId: tech.id, complaintId: { in: complaintIds }, createdAt: { gte: period.start, lte: period.end } },
					select: { complaintId: true, inventoryId: true, quantityUsed: true, inventory: { select: { itemName: true, ...UNIT_SELECT } } },
					orderBy: { id: "asc" },
				})
			: [],
		attendanceRecords(tech.id, period.from, period.to),
		approvedLeaveDates(tech.id, period.from, period.to),
	]);

	return assembleDetailedReport({ header: header(tech, period, generatedBy, now), period, today: dubaiTodayYmd(now), visits, complaints, responses, usages, records, leave });
}

/** What the database gave for a day / week / month / custom report (see detailedReport for the queries). */
export interface DetailedInputs {
	header: ReportHeader;
	period: ReportPeriod;
	/** Today's Dubai day, for the "no entry" count */
	today: string;
	visits: Visit[];
	complaints: {
		id: number;
		apartmentNumber: string | null;
		description: string;
		isPrivate: boolean | null;
		buildingName: string;
		building: { buildingName: string } | null;
		/** All technicians' visits of the job, oldest first */
		workTimes: { endTime: Date | null }[];
	}[];
	responses: { complaintId: number; response: string; createdAt: Date }[];
	usages: { complaintId: number; inventoryId: number; quantityUsed: number; inventory: UnitSource & { itemName: string } }[];
	records: Rec[];
	leave: Set<string>;
}

/** Pure: turns the rows read for a period into the report (no database access, so it can be checked with made-up rows). */
export function assembleDetailedReport(input: DetailedInputs): DetailedReport {
	const { header: head, period, today, visits, complaints, responses, usages, records, leave } = input;
	const complaintById = new Map(complaints.map((c) => [c.id, c]));
	const responsesBy = new Map<number, typeof responses>();
	for (const r of responses) responsesBy.set(r.complaintId, [...(responsesBy.get(r.complaintId) ?? []), r]);
	const usagesBy = new Map<number, typeof usages>();
	for (const u of usages) usagesBy.set(u.complaintId, [...(usagesBy.get(u.complaintId) ?? []), u]);
	const visitsBy = new Map<number, Visit[]>();
	for (const v of visits) visitsBy.set(v.complaintId, [...(visitsBy.get(v.complaintId) ?? []), v]);

	const jobs: JobRow[] = [];
	for (const [complaintId, vs] of visitsBy) {
		const c = complaintById.get(complaintId);
		if (!c) continue; // deleted while we read: skip
		const days = [...new Set(vs.map((v) => dubaiYmd(v.start)))].sort();
		const kinds = vs.map(classifyVisit);
		const latest = c.workTimes[c.workTimes.length - 1];
		// Materials of this job, one line per item (the same item logged twice is added up)
		const perItem = new Map<number, { itemName: string; qty: number; unit: ReturnType<typeof unitRef> }>();
		for (const u of usagesBy.get(complaintId) ?? []) {
			const cur = perItem.get(u.inventoryId);
			if (cur) cur.qty += u.quantityUsed;
			else perItem.set(u.inventoryId, { itemName: u.inventory.itemName, qty: u.quantityUsed, unit: unitRef(u.inventory) });
		}
		const materials: MaterialUse[] = [...perItem.values()].map((m) => ({ itemName: m.itemName, text: formatQty(m.qty, m.unit) }));
		const notes = (responsesBy.get(complaintId) ?? []).map((r) => r.response.trim()).filter(Boolean).join(" | ");
		jobs.push({
			complaintId,
			visitDays: days,
			building: linkedBuildingName(c) || "—",
			apartment: c.apartmentNumber?.trim() || "—",
			isPrivate: c.isPrivate === true,
			description: trimText(c.description, DESCRIPTION_MAX_CHARS),
			visits: vs.length,
			minutes: toMinutes(mergeCountedVisits(vs).reduce((s, x) => s + x.ms, 0)),
			openVisits: kinds.filter((k) => k === "open").length,
			longVisits: kinds.filter((k) => k === "long").length,
			status: latest?.endTime ? "Completed" : "In Progress",
			materials,
			notes: notes ? trimText(notes, NOTE_MAX_CHARS) : "",
		});
	}
	jobs.sort((a, b) => (a.visitDays[0] < b.visitDays[0] ? -1 : a.visitDays[0] > b.visitDays[0] ? 1 : a.complaintId - b.complaintId));

	// Materials totals over the listed jobs
	const matTotals = new Map<number, { itemName: string; qty: number; unit: ReturnType<typeof unitRef>; jobs: Set<number> }>();
	for (const u of usages) {
		const cur = matTotals.get(u.inventoryId);
		if (cur) {
			cur.qty += u.quantityUsed;
			cur.jobs.add(u.complaintId);
		} else matTotals.set(u.inventoryId, { itemName: u.inventory.itemName, qty: u.quantityUsed, unit: unitRef(u.inventory), jobs: new Set([u.complaintId]) });
	}
	const materials: MaterialTotal[] = [...matTotals.values()]
		.map((m) => ({ itemName: m.itemName, text: formatQty(m.qty, m.unit), jobs: m.jobs.size }))
		.sort((a, b) => a.itemName.localeCompare(b.itemName));

	const kinds = visits.map(classifyVisit);
	return {
		kind: "detail",
		header: head,
		attendance: attendanceFigures(period.from, period.to, period.days, records, leave, today),
		totals: {
			jobs: jobs.length,
			visits: visits.length,
			minutes: toMinutes(mergeCountedVisits(visits).reduce((s, x) => s + x.ms, 0)),
			openVisits: kinds.filter((k) => k === "open").length,
			longVisits: kinds.filter((k) => k === "long").length,
			daysWithVisits: new Set(visits.map((v) => dubaiYmd(v.start))).size,
			materialLines: usages.length,
		},
		jobs,
		materials,
	};
}

// ───────────────────────────── year ─────────────────────────────

async function yearReport(tech: TechnicianInfo, period: ReportPeriod, generatedBy: string, now: Date): Promise<YearReport> {
	const year = period.year!;
	const [visitRows, records, leave, penalties, bonuses] = await Promise.all([
		prismaClient.workTimes.findMany({
			where: { userId: tech.id, startTime: { gte: period.start, lte: period.end } },
			select: { complaintId: true, startTime: true, endTime: true },
		}),
		attendanceRecords(tech.id, period.from, period.to),
		approvedLeaveDates(tech.id, period.from, period.to),
		prismaClient.penalty.findMany({ where: { userId: tech.id, effectiveMonth: { startsWith: `${year}-` } }, select: { effectiveMonth: true, amount: true } }),
		prismaClient.bonus.findMany({ where: { userId: tech.id, month: { startsWith: `${year}-` } }, select: { month: true, amount: true } }),
	]);
	const visits: Visit[] = visitRows.map((v) => ({ complaintId: v.complaintId, start: v.startTime, end: v.endTime }));
	return assembleYearReport({ header: header(tech, period, generatedBy, now), year, visits, records, leave, penalties, bonuses });
}

export interface YearInputs {
	header: ReportHeader;
	year: number;
	visits: Visit[];
	records: Rec[];
	leave: Set<string>;
	penalties: { effectiveMonth: string; amount: number | null }[];
	bonuses: { month: string; amount: number }[];
}

/** Pure: the yearly summary from the rows read for the year. */
export function assembleYearReport(input: YearInputs): YearReport {
	const { year, visits, records, leave, penalties, bonuses } = input;
	const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
	const attendanceByDate = new Map(records.map((r) => [r.date, r.status]));
	// Overlapping visits are merged across the WHOLE year first (as a custom range does), and each merged block belongs to the month
	// its first visit started in. Merging per month would count a stretch twice when two overlapping visits start in different
	// months (one just before midnight on the last day, one just after), and the months would add up to more than the year.
	const minutesMsByMonth = new Map<string, number>();
	for (const c of mergeCountedVisits(visits)) {
		const month = dubaiYmd(new Date(c.startMs)).slice(0, 7);
		minutesMsByMonth.set(month, (minutesMsByMonth.get(month) ?? 0) + c.ms);
	}
	const rows: YearMonthRow[] = months.map((month) => {
		const vs = visits.filter((v) => dubaiYmd(v.start).startsWith(month));
		const pen = penalties.filter((p) => p.effectiveMonth === month);
		let daysPresent = 0;
		for (const [d, s] of attendanceByDate) if (d.startsWith(month) && s !== "ABSENT") daysPresent++;
		let leaveDays = 0;
		for (const d of leave) if (d.startsWith(month) && !attendanceByDate.has(d)) leaveDays++;
		return {
			month,
			jobs: new Set(vs.map((v) => v.complaintId)).size,
			visits: vs.length,
			minutes: toMinutes(minutesMsByMonth.get(month) ?? 0),
			daysPresent,
			leaveDays,
			penaltyCount: pen.length,
			penaltyAmount: sumAed(pen.map((p) => p.amount ?? 0)),
			bonusAmount: sumAed(bonuses.filter((b) => b.month === month).map((b) => b.amount)),
		};
	});

	const kinds = visits.map(classifyVisit);
	return {
		kind: "year",
		header: input.header,
		months: rows,
		totals: {
			jobs: new Set(visits.map((v) => v.complaintId)).size,
			visits: visits.length,
			minutes: rows.reduce((s, r) => s + r.minutes, 0),
			daysPresent: rows.reduce((s, r) => s + r.daysPresent, 0),
			leaveDays: rows.reduce((s, r) => s + r.leaveDays, 0),
			penaltyCount: rows.reduce((s, r) => s + r.penaltyCount, 0),
			penaltyAmount: sumAed(rows.map((r) => r.penaltyAmount)),
			bonusAmount: sumAed(rows.map((r) => r.bonusAmount)),
			openVisits: kinds.filter((k) => k === "open").length,
			longVisits: kinds.filter((k) => k === "long").length,
			daysWithVisits: new Set(visits.map((v) => dubaiYmd(v.start))).size,
		},
	};
}

/** Compiles the report for a technician and a resolved period. `generatedBy` is the viewer's name. */
export function buildTechnicianReport(tech: TechnicianInfo, period: ReportPeriod, generatedBy: string, now: Date = new Date()): Promise<TechnicianReport> {
	return period.mode === "YEAR" ? yearReport(tech, period, generatedBy, now) : detailedReport(tech, period, generatedBy, now);
}

export type CompileResult = { ok: true; report: TechnicianReport } | { ok: false; message: string };

/** Validates raw input (URL parameters or a client's request), then compiles the report. The caller has already checked the viewer's role. */
export async function compileTechnicianReport(rawInput: unknown, generatedBy: string, now: Date = new Date()): Promise<CompileResult> {
	const parsed = reportInputSchema.safeParse(rawInput);
	if (!parsed.success) {
		// Fixed messages (each has its Arabic in lib/messages-ar.ts), never zod's own wording
		const field = parsed.error.issues[0]?.path[0];
		const message = field === "technicianId" ? "Choose a technician." : field === "year" ? "Choose a year." : field === "month" ? "Invalid month." : field === "date" || field === "from" || field === "to" ? "Invalid date." : "Invalid input";
		return { ok: false, message };
	}
	const resolved = resolvePeriod(parsed.data);
	if (!resolved.ok) return { ok: false, message: resolved.message };
	const tech = await loadTechnician(parsed.data.technicianId);
	if (!tech) return { ok: false, message: "Choose a technician." };
	return { ok: true, report: await buildTechnicianReport(tech, resolved.period, generatedBy, now) };
}
