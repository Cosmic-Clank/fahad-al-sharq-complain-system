import React from "react";
import NewInquiryForm from "@/app/(auth)/dashboard/components/inquiries/NewInquiryForm";
import { withRole } from "@/lib/page-guard";

async function page() {
	return <NewInquiryForm base='/dashboard/employee/inquiries' />;
}

export default withRole(["EMPLOYEE"], page);
