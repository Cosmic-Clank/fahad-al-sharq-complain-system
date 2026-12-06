import React from "react";
import PurchaseOrderFormPage from "@/app/(auth)/dashboard/components/PurchaseOrderFormPage";
import { withRole } from "@/lib/page-guard";

async function page({ searchParams }: { searchParams: Promise<{ supplier?: string }> }) {
	const supplierId = Number((await searchParams).supplier);
	return <PurchaseOrderFormPage role='inventory_manager' supplierId={Number.isInteger(supplierId) && supplierId > 0 ? supplierId : undefined} />;
}

export default withRole(["INVENTORY_MANAGER"], page);
