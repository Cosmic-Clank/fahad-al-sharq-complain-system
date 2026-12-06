import React from "react";
import PurchaseOrderFormPage from "@/app/(auth)/dashboard/components/PurchaseOrderFormPage";
import { withRole } from "@/lib/page-guard";

async function page({ params }: { params: Promise<{ id: string }> }) {
	const id = Number((await params).id);
	return <PurchaseOrderFormPage role='admin' id={Number.isInteger(id) ? id : 0} />;
}

export default withRole(["ADMIN"], page);
