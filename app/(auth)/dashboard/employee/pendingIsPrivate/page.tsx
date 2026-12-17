import React from "react";
import ComplaintsTable from "../../components/ComplaintsTable";
import { withRole } from "@/lib/page-guard";

async function page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
	return <ComplaintsTable privateNav status='In Progress' role='employee' searchParams={await searchParams} />;
}

export default withRole(["EMPLOYEE"], page);