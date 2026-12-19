import React from "react";
import InquiryInboxView from "@/app/(auth)/dashboard/components/inquiries/InquiryInboxView";
import { withRole } from "@/lib/page-guard";

async function page({ searchParams }: { searchParams: Promise<{ status?: string; type?: string }> }) {
	return <InquiryInboxView base='/dashboard/hr_manager/inquiries' searchParams={await searchParams} />;
}

export default withRole(["HR_MANAGER"], page);
