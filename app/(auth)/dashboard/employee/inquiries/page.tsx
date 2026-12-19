import React from "react";
import MyInquiriesView from "@/app/(auth)/dashboard/components/inquiries/MyInquiriesView";
import { withRole } from "@/lib/page-guard";

async function page() {
	return <MyInquiriesView base='/dashboard/employee/inquiries' />;
}

export default withRole(["EMPLOYEE"], page);
