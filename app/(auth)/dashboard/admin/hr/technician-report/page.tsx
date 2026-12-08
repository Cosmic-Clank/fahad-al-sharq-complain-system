import React from "react";
import TechnicianReportView from "./TechnicianReportView";
import { withRole } from "@/lib/page-guard";

async function page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
	return <TechnicianReportView searchParams={await searchParams} employeesBase='/dashboard/admin/employees' complaintBase='/dashboard/admin/complaint' />;
}

export default withRole(["ADMIN"], page);
