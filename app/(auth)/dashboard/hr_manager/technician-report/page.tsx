import React from "react";
import TechnicianReportView from "@/app/(auth)/dashboard/admin/hr/technician-report/TechnicianReportView";
import { withRole } from "@/lib/page-guard";

async function page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
	// The HR manager cannot open the admin complaint pages, so job numbers are not links here
	return <TechnicianReportView searchParams={await searchParams} employeesBase='/dashboard/hr_manager/employees' complaintBase={null} />;
}

export default withRole(["HR_MANAGER"], page);
