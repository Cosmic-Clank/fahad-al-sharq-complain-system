import React from "react";
import SuppliersClient from "@/app/(auth)/dashboard/components/SuppliersClient";
import { getSuppliers } from "@/app/(auth)/dashboard/components/supplier-actions";
import { withRole } from "@/lib/page-guard";

async function page() {
	const suppliers = await getSuppliers();
	return <SuppliersClient suppliers={suppliers} role='inventory_manager' />;
}

export default withRole(["INVENTORY_MANAGER"], page);
