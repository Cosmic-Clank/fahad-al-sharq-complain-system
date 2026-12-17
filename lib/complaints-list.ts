// The complaints lists (admin + technician dashboards): filters, sort keys and row shape shared by the server query
// (lib/complaints-list-server.ts) and the client table (dashboard/components/data-table.tsx). Client-safe.
// Everything lives in the URL: ?page, ?size, ?sort (see lib/data-grid-params.ts) plus the filters below.

import { parseGridParams, type GridState } from "./data-grid-params";

/** Status is computed from WorkTimes, never stored: none → Incomplete; latest has an end → Completed; else In Progress. */
export type ComplaintStatus = "Completed" | "In Progress" | "Incomplete";

/** Complaints created before this never show in the dashboards. */
export const COMPLAINTS_LIST_CUTOFF = new Date("2026-01-01");

export const COMPLAINT_SORTABLE = [
	"id",
	"type",
	"assignedTo",
	"customerName",
	"customerEmail",
	"customerPhone",
	"buildingName",
	"apartmentNumber",
	"convenientTime",
	"description",
	"createdAt",
	"status",
	"completedBy",
	"workedOn",
] as const;
export type ComplaintSortId = (typeof COMPLAINT_SORTABLE)[number];

export const COMPLAINT_PAGE_SIZES = [10, 15, 20, 25, 30, 50] as const;

/** URL filter keys. `emirate` and `building` match the complaint's building (by id; see lib/building-link-server.ts). */
export type ComplaintFilters = {
	emirate: string | null;
	building: number | null;
	/** Submission date range, Dubai calendar days (YYYY-MM-DD) */
	from: string | null;
	to: string | null;
	/** null = all complaints. On `privateNav` pages a missing `type` param means "private" and all is `type=all`. */
	type: "public" | "private" | null;
	/** Free text: id, customer, phone, email, building, apartment, description, assigned username */
	q: string | null;
};

export type ComplaintListParams = GridState & ComplaintFilters;

type ParamSource = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const validYmd = (s: string) => YMD.test(s) && !isNaN(new Date(`${s}T00:00:00Z`).getTime());

/** `defaultType`: what a missing `type` param means (the "Private Complaints" pages open on "private"; `type=all` is then the explicit all). */
export function parseComplaintFilters(sp: ParamSource, opts?: { defaultType?: "private" }): ComplaintFilters {
	const emirate = one(sp.emirate).trim().slice(0, 60);
	const buildingText = one(sp.building);
	const building = /^\d{1,9}$/.test(buildingText) && Number(buildingText) > 0 ? Number(buildingText) : null;
	const from = one(sp.from);
	const to = one(sp.to);
	const type = one(sp.type);
	const q = one(sp.q).trim().slice(0, 100);
	return {
		emirate: emirate || null,
		building,
		from: validYmd(from) ? from : null,
		to: validYmd(to) ? to : null,
		type: type === "public" || type === "private" ? type : type === "all" ? null : (opts?.defaultType ?? null),
		q: q || null,
	};
}

export function parseComplaintListParams(sp: ParamSource, opts?: { defaultType?: "private" }): ComplaintListParams {
	return { ...parseGridParams(sp, { pageSizeOptions: COMPLAINT_PAGE_SIZES, sortable: COMPLAINT_SORTABLE }), ...parseComplaintFilters(sp, opts) };
}

export type ComplaintListRow = {
	id: string;
	isPrivate: boolean;
	/** Username of the assigned technician */
	assignedTo: string | null;
	/** Assigned to the person viewing the list (highlighted, sorted first by default) */
	mine: boolean;
	customerName: string;
	customerEmail: string;
	customerPhone: string;
	/** The building's current name (stored text for rows not linked to a building) */
	buildingName: string;
	apartmentNumber: string;
	convenientTime: string;
	/** First 100 characters (+ "...") */
	description: string;
	/** Dubai date, "Mon Oct 19 2026" */
	createdAt: string;
	status: ComplaintStatus;
	/** Who recorded the latest visit, and its Dubai date */
	completedBy: string | null;
	workedOn: string | null;
};

export type ComplaintStatusCounts = { completed: number; inProgress: number; incomplete: number; total: number };

export const CONVENIENT_TIME_LABELS: Record<string, string> = {
	EIGHT_AM_TO_TEN_AM: "8am to 10am",
	TEN_AM_TO_TWELVE_PM: "10am to 12pm",
	TWELVE_PM_TO_TWO_PM: "12pm to 2pm",
	TWO_PM_TO_FOUR_PM: "2pm to 4pm",
	FOUR_PM_TO_SIX_PM: "4pm to 6pm",
	SIX_PM_TO_EIGHT_PM: "6pm to 8pm",
	EIGHT_PM_TO_TEN_PM: "8pm to 10pm",
	TEN_PM_TO_TWELVE_AM: "10pm to 12am",
	TWELVE_AM_TO_TWO_AM: "12am to 2am",
	TWO_AM_TO_FOUR_AM: "2am to 4am",
	FOUR_AM_TO_SIX_AM: "4am to 6am",
	SIX_AM_TO_EIGHT_AM: "6am to 8am",
};
