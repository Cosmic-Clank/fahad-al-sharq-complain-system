import React from "react";
import LeaveSalaryView from "@/app/(auth)/dashboard/admin/hr/leave-salary/LeaveSalaryView";
import { withRole } from "@/lib/page-guard";

async function page({ searchParams }: { searchParams: Promise<{ year?: string; status?: string }> }) {
	return <LeaveSalaryView searchParams={await searchParams} employeesBase='/dashboard/hr_manager/employees' />;
}

export default withRole(["HR_MANAGER"], page);
