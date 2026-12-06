import React from "react";
import PurchaseOrderList, { parsePoFilter } from "@/app/(auth)/dashboard/components/PurchaseOrderList";
import { withRole } from "@/lib/page-guard";

async function page({ searchParams }: { searchParams: Promise<{ status?: string; supplier?: string }> }) {
	const sp = await searchParams;
	const supplierId = Number(sp.supplier);
	return <PurchaseOrderList filter={parsePoFilter(sp.status)} supplierId={Number.isInteger(supplierId) && supplierId > 0 ? supplierId : undefined} role='inventory_manager' />;
}

export default withRole(["INVENTORY_MANAGER"], page);
