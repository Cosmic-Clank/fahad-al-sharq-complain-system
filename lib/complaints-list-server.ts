// Database side of the complaints lists: filter, count, sort and page in Postgres, so a list page sends one page of
// rows to the browser instead of every complaint. Client-safe types and URL parsing: lib/complaints-list.ts.
//
// The rules are the ones the lists always used (compare scripts showed identical ids and counts on 2026-12-16):
// - only complaints created on/after COMPLAINTS_LIST_CUTOFF;
// - status from the LATEST work time (by date, then id): none → Incomplete, ended → Completed, else In Progress;
// - emirate / building filters match the complaint's EFFECTIVE building (its buildingId, else the one building whose
//   current name is exactly its text, never for a private complaint's typed name; see lib/building-link-server.ts),
//   emirate compared case-insensitively;
// - default order: complaints assigned to the viewer first, then newest first. A column sort replaces that order and
//   keeps it only as the tie-break. Empty values sort last both ways.
import prismaClient from "./prisma";
import { Prisma } from "@/app/generated/prisma";
import { dubaiDateString, dubaiDayEnd, dubaiDayStart } from "./dubai-time";
import { clampPage } from "./data-grid-params";
import {
	COMPLAINTS_LIST_CUTOFF,
	CONVENIENT_TIME_LABELS,
	type ComplaintListParams,
	type ComplaintListRow,
	type ComplaintSortId,
	type ComplaintStatus,
	type ComplaintStatusCounts,
} from "./complaints-list";

// Text columns sort trimmed, so a value saved with leading spaces does not jump to the top.
const SORT_SQL: Record<ComplaintSortId, Prisma.Sql> = {
	id: Prisma.sql`id`,
	type: Prisma.sql`(CASE WHEN "isPrivate" THEN 'Private' ELSE 'Public' END)`,
	assignedTo: Prisma.sql`lower(NULLIF(btrim("assignedTo"), ''))`,
	customerName: Prisma.sql`lower(NULLIF(btrim("customerName"), ''))`,
	customerEmail: Prisma.sql`lower(NULLIF(btrim("customerEmail"), ''))`,
	customerPhone: Prisma.sql`NULLIF(btrim("customerPhone"), '')`,
	buildingName: Prisma.sql`lower(NULLIF(btrim("buildingName"), ''))`,
	apartmentNumber: Prisma.sql`lower(NULLIF(btrim("apartmentNumber"), ''))`,
	convenientTime: Prisma.sql`"convenientTimeOrder"`,
	description: Prisma.sql`lower(NULLIF(btrim(description), ''))`,
	createdAt: Prisma.sql`"createdAt"`,
	status: Prisma.sql`status`,
	completedBy: Prisma.sql`lower(NULLIF(btrim("completedBy"), ''))`,
	workedOn: Prisma.sql`"workedOn"`,
};

/** `%` and `_` typed by the user are literal characters, not wildcards. */
function likePattern(text: string): string {
	return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Every filter except the list's status (counts are per status). */
function filterSql(p: ComplaintListParams): Prisma.Sql {
	const parts: Prisma.Sql[] = [Prisma.sql`c."createdAt" >= ${COMPLAINTS_LIST_CUTOFF}`];
	if (p.emirate) parts.push(Prisma.sql`lower(eb.emirate) = lower(${p.emirate})`);
	if (p.building !== null) parts.push(Prisma.sql`COALESCE(c."buildingId", un.id) = ${p.building}`);
	if (p.from) parts.push(Prisma.sql`c."createdAt" >= ${dubaiDayStart(p.from)}`);
	if (p.to) parts.push(Prisma.sql`c."createdAt" <= ${dubaiDayEnd(p.to)}`);
	if (p.type === "private") parts.push(Prisma.sql`c."isPrivate" IS TRUE`);
	if (p.type === "public") parts.push(Prisma.sql`c."isPrivate" IS NOT TRUE`);
	if (p.q) {
		const like = likePattern(p.q);
		const idMatch = /^#?\d{1,9}$/.test(p.q) ? Prisma.sql`c.id = ${Number(p.q.replace("#", ""))} OR ` : Prisma.empty;
		parts.push(Prisma.sql`(${idMatch}c."customerName" ILIKE ${like} OR c."customerPhone" ILIKE ${like} OR c."customerEmail" ILIKE ${like}
			OR COALESCE(b."buildingName", c."buildingName") ILIKE ${like} OR c."apartmentNumber" ILIKE ${like}
			OR c.description ILIKE ${like} OR au.username ILIKE ${like})`);
	}
	return Prisma.join(parts, " AND ");
}

/** The filtered complaints with their computed status, as a CTE named `base`. */
function baseCte(p: ComplaintListParams): Prisma.Sql {
	return Prisma.sql`
		WITH unique_names AS (
			SELECT "buildingName", MIN(id) AS id FROM "Buildings" GROUP BY "buildingName" HAVING COUNT(*) = 1
		),
		lw AS (
			SELECT DISTINCT ON (w."complaintId") w."complaintId", w.date, w."endTime", u."fullName"
			FROM "WorkTimes" w JOIN "User" u ON u.id = w."userId"
			ORDER BY w."complaintId", w.date DESC, w.id DESC
		),
		base AS (
			SELECT c.id, c."createdAt", c."isPrivate", c."assignedToId", au.username AS "assignedTo",
				c."customerName", c."customerEmail", c."customerPhone",
				COALESCE(b."buildingName", c."buildingName") AS "buildingName",
				c."apartmentNumber", c."convenientTime"::text AS "convenientTime",
				array_position(enum_range(NULL::"ConvenientTime"), c."convenientTime") AS "convenientTimeOrder", c.description,
				lw.date AS "workedOn", lw."fullName" AS "completedBy",
				CASE WHEN lw."complaintId" IS NULL THEN 'Incomplete' WHEN lw."endTime" IS NOT NULL THEN 'Completed' ELSE 'In Progress' END AS status
			FROM "Complaint" c
			LEFT JOIN "Buildings" b ON b.id = c."buildingId"
			LEFT JOIN unique_names un ON c."buildingId" IS NULL AND c."isPrivate" IS NOT TRUE AND un."buildingName" = c."buildingName"
			LEFT JOIN "Buildings" eb ON eb.id = COALESCE(c."buildingId", un.id)
			LEFT JOIN "User" au ON au.id = c."assignedToId"
			LEFT JOIN lw ON lw."complaintId" = c.id
			WHERE ${filterSql(p)}
		)`;
}

type RawRow = {
	id: number;
	createdAt: Date;
	isPrivate: boolean | null;
	assignedToId: number | null;
	assignedTo: string | null;
	customerName: string;
	customerEmail: string | null;
	customerPhone: string;
	buildingName: string | null;
	apartmentNumber: string;
	convenientTime: string;
	description: string;
	workedOn: Date | null;
	completedBy: string | null;
	status: ComplaintStatus;
};

function orderSql(p: ComplaintListParams, viewerId: number): Prisma.Sql {
	const mineFirst = Prisma.sql`CASE WHEN "assignedToId" = ${viewerId} THEN 0 ELSE 1 END, "createdAt" DESC, id DESC`;
	if (!p.sort) return mineFirst;
	const expr = SORT_SQL[p.sort.id as ComplaintSortId];
	if (!expr) return mineFirst;
	return Prisma.sql`${expr} ${p.sort.desc ? Prisma.sql`DESC` : Prisma.sql`ASC`} NULLS LAST, ${mineFirst}`;
}

function pageQuery(p: ComplaintListParams, status: ComplaintStatus | undefined, viewerId: number, page: number) {
	// The whole query is composed with Prisma.sql and passed as one object: nested fragments inside a $queryRaw`...`
	// template are not recognised in the Next bundle (they become $1 parameters).
	return prismaClient.$queryRaw<RawRow[]>(Prisma.sql`
		${baseCte(p)}
		SELECT * FROM base
		${status ? Prisma.sql`WHERE status = ${status}` : Prisma.empty}
		ORDER BY ${orderSql(p, viewerId)}
		LIMIT ${p.size} OFFSET ${(page - 1) * p.size}`);
}

/**
 * One page of a complaints list + the per-status counts of everything matching the filters.
 * `viewerId` must come from the session (requireRole), never from the request.
 */
export async function getComplaintsPage(p: ComplaintListParams, status: ComplaintStatus | undefined, viewerId: number) {
	const [countRows, firstTry] = await Promise.all([
		prismaClient.$queryRaw<{ status: ComplaintStatus; n: number }[]>(Prisma.sql`${baseCte(p)} SELECT status, COUNT(*)::int AS n FROM base GROUP BY status`),
		pageQuery(p, status, viewerId, p.page),
	]);
	const byStatus = new Map(countRows.map((r) => [r.status, r.n]));
	// The list's own status filter applies to the counts too (they describe the rows the list can show)
	const pick = (s: ComplaintStatus) => (!status || status === s ? (byStatus.get(s) ?? 0) : 0);
	const counts: ComplaintStatusCounts = { completed: pick("Completed"), inProgress: pick("In Progress"), incomplete: pick("Incomplete"), total: 0 };
	counts.total = counts.completed + counts.inProgress + counts.incomplete;

	// A page past the end (the filters shrank the list) shows the last page instead, like the grid does
	const page = clampPage(p.page, counts.total, p.size);
	const raw = page === p.page ? firstTry : await pageQuery(p, status, viewerId, page);

	const rows: ComplaintListRow[] = raw.map((r) => ({
		id: String(r.id),
		isPrivate: r.isPrivate ?? false,
		assignedTo: r.assignedTo,
		mine: r.assignedToId === viewerId,
		customerName: r.customerName,
		customerEmail: r.customerEmail || "-",
		customerPhone: r.customerPhone,
		buildingName: r.buildingName || "-",
		apartmentNumber: r.apartmentNumber,
		convenientTime: CONVENIENT_TIME_LABELS[r.convenientTime] ?? r.convenientTime,
		description: r.description.length > 100 ? `${r.description.substring(0, 100)}...` : r.description,
		createdAt: dubaiDateString(r.createdAt),
		status: r.status,
		completedBy: r.completedBy,
		workedOn: r.workedOn ? dubaiDateString(r.workedOn) : null,
	}));
	return { rows, counts, page };
}
