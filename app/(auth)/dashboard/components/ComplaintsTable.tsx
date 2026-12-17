import React, { Suspense } from "react";
import { CheckCircle2, ClipboardList, Clock, XCircle } from "lucide-react";
import PageHeader from "@/components/PageHeader";
import CustomDataTable from "./data-table";
import { requireRole } from "@/lib/authz";
import { listEmirates } from "@/lib/buildings-server";
import { getBuildingsByEmirate } from "./buildingActions";
import { parseComplaintListParams, type ComplaintStatus } from "@/lib/complaints-list";
import { getComplaintsPage } from "@/lib/complaints-list-server";
import NotAuthorized from "./NotAuthorized";
import { FiltersSkeleton, LoadingStatus, StatChipsSkeleton, TableSkeleton } from "@/components/skeletons/parts";

type SearchParams = Record<string, string | string[] | undefined>;

const HEADINGS = {
	all: { icon: ClipboardList, title: "All Complaints", what: "Every complaint submitted" },
	Completed: { icon: CheckCircle2, title: "Completed Complaints", what: "Complaints whose work is finished, submitted" },
	"In Progress": { icon: Clock, title: "Pending Complaints", what: "Complaints with work in progress, submitted" },
	Incomplete: { icon: XCircle, title: "Incomplete Complaints", what: "Complaints nobody has started work on, submitted" },
} as const;

/**
 * A complaints list page: one page of rows, filtered / sorted / paged in the database from the URL
 * (see lib/complaints-list-server.ts). Admins and technicians both see every complaint since the cutoff;
 * the ones assigned to the viewer sort first. Who is viewing comes from the session, never from the URL.
 */
async function ComplaintsTable({ role, status, privateNav, searchParams }: { role: "admin" | "employee"; status?: ComplaintStatus; /** Opened from the "Private Complaints" sidebar group (opens on Type = Private; `type=all` shows everything) */ privateNav?: boolean; searchParams: SearchParams }) {
	const actor = await requireRole([role === "admin" ? "ADMIN" : "EMPLOYEE"]);
	if (!actor) return <NotAuthorized />;

	const params = parseComplaintListParams(searchParams, privateNav ? { defaultType: "private" } : undefined);
	const heading = HEADINGS[status ?? "all"];
	const description = `${heading.what} since 1 January 2026. ${role === "employee" ? "Yours are highlighted and listed first. " : ""}${privateNav ? "Private jobs are shown by default; change the Type filter to see public ones too. " : ""}Click a row to open it.`;
	return (
		<div className='p-4 space-y-4'>
			<PageHeader icon={heading.icon} title={heading.title} description={description} />
			{/* The strip shows at once; the rows, counts and emirates / buildings are fetched together below it */}
			<Suspense
				fallback={
					<LoadingStatus className='space-y-4'>
						<FiltersSkeleton fields={5} chipRow />
						<StatChipsSkeleton />
						<TableSkeleton rows={8} cols={8} />
					</LoadingStatus>
				}>
				<ComplaintsListBody params={params} status={status} actorId={actor.id} role={role} privateNav={privateNav} />
			</Suspense>
		</div>
	);
}

async function ComplaintsListBody({ params, status, actorId, role, privateNav }: { params: ReturnType<typeof parseComplaintListParams>; status?: ComplaintStatus; actorId: number; role: "admin" | "employee"; privateNav?: boolean }) {
	const [{ rows, counts }, emirates, buildings] = await Promise.all([
		getComplaintsPage(params, status, actorId),
		listEmirates(),
		params.emirate ? getBuildingsByEmirate(params.emirate) : Promise.resolve([]),
	]);
	const filters = { emirate: params.emirate, building: params.building, from: params.from, to: params.to, type: params.type, q: params.q };
	return <CustomDataTable rows={rows} counts={counts} role={role} emirates={emirates} buildings={buildings} filters={filters} privateNav={privateNav} />;
}

export default ComplaintsTable;
