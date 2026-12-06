import React from "react";
import LowStockPage, { parseLowStockTab } from "@/app/(auth)/dashboard/components/LowStockPage";
import { withRole } from "@/lib/page-guard";

async function page({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
	return <LowStockPage role='inventory_manager' tab={parseLowStockTab((await searchParams).tab)} />;
}

export default withRole(["INVENTORY_MANAGER"], page);
