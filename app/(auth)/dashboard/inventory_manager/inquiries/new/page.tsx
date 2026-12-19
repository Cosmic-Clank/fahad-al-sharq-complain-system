import React from "react";
import NewInquiryForm from "@/app/(auth)/dashboard/components/inquiries/NewInquiryForm";
import { withRole } from "@/lib/page-guard";

async function page() {
	return <NewInquiryForm base='/dashboard/inventory_manager/inquiries' />;
}

export default withRole(["INVENTORY_MANAGER"], page);
