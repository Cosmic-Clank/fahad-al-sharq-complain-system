import React from "react";
import CustomDataTable from "./data-table";
import { requireRole } from "@/lib/authz";
import { listEmirates } from "@/lib/buildings-server";
import { getBuildingsByEmirate } from "./buildingActions";
import { parseComplaintListParams, type ComplaintStatus } from "@/lib/complaints-list";
import { getComplaintsPage } from "@/lib/complaints-list-server";
import NotAuthorized from "./NotAuthorized";

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * A complaints list page: one page of rows, filtered / sorted / paged in the database from the URL
 * (see lib/complaints-list-server.ts). Admins and technicians both see every complaint since the cutoff;
 * the ones assigned to the viewer sort first. Who is viewing comes from the session, never from the URL.
 */
async function ComplaintsTable({ role, status, searchParams }: { role: "admin" | "employee"; status?: ComplaintStatus; searchParams: SearchParams }) {
	const actor = await requireRole([role === "admin" ? "ADMIN" : "EMPLOYEE"]);
	if (!actor) return <NotAuthorized />;

	const params = parseComplaintListParams(searchParams);
	const [{ rows, counts }, emirates, buildings] = await Promise.all([
		getComplaintsPage(params, status, actor.id),
		listEmirates(),
		params.emirate ? getBuildingsByEmirate(params.emirate) : Promise.resolve([]),
	]);

	const filters = { emirate: params.emirate, building: params.building, from: params.from, to: params.to, type: params.type, q: params.q };
	return <CustomDataTable rows={rows} counts={counts} role={role} emirates={emirates} buildings={buildings} filters={filters} />;
}

export default ComplaintsTable;
