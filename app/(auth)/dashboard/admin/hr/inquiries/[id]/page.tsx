import React from "react";
import InquiryDetailView from "@/app/(auth)/dashboard/components/inquiries/InquiryDetailView";
import { withRole } from "@/lib/page-guard";

async function page({ params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	return <InquiryDetailView base='/dashboard/admin/hr/inquiries' id={id} />;
}

export default withRole(["ADMIN"], page);
