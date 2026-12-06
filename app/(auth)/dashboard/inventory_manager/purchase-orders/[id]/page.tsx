import React from "react";
import PurchaseOrderDetail from "@/app/(auth)/dashboard/components/PurchaseOrderDetail";
import { withRole } from "@/lib/page-guard";

async function page({ params }: { params: Promise<{ id: string }> }) {
	const id = Number((await params).id);
	return <PurchaseOrderDetail id={Number.isInteger(id) ? id : 0} role='inventory_manager' />;
}

export default withRole(["INVENTORY_MANAGER"], page);
