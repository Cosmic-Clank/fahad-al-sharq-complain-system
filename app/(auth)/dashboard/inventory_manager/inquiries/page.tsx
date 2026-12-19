import React from "react";
import MyInquiriesView from "@/app/(auth)/dashboard/components/inquiries/MyInquiriesView";
import { withRole } from "@/lib/page-guard";

async function page() {
	return <MyInquiriesView base='/dashboard/inventory_manager/inquiries' />;
}

export default withRole(["INVENTORY_MANAGER"], page);
