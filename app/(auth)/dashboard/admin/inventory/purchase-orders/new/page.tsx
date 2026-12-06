import React from "react";
import PurchaseOrderFormPage, { parseItemIds } from "@/app/(auth)/dashboard/components/PurchaseOrderFormPage";
import { withRole } from "@/lib/page-guard";

async function page({ searchParams }: { searchParams: Promise<{ supplier?: string; items?: string }> }) {
	const sp = await searchParams;
	const supplierId = Number(sp.supplier);
	return <PurchaseOrderFormPage role='admin' supplierId={Number.isInteger(supplierId) && supplierId > 0 ? supplierId : undefined} itemIds={parseItemIds(sp.items)} />;
}

export default withRole(["ADMIN"], page);
