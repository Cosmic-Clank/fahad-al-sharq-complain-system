import React from "react";
import LeaveSalaryView from "./LeaveSalaryView";
import { withRole } from "@/lib/page-guard";

async function page({ searchParams }: { searchParams: Promise<{ year?: string; status?: string }> }) {
	return <LeaveSalaryView searchParams={await searchParams} employeesBase='/dashboard/admin/employees' />;
}

export default withRole(["ADMIN"], page);
