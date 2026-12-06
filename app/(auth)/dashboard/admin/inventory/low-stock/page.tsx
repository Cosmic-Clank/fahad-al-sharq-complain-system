import React from "react";
import LowStockPage, { parseLowStockTab } from "@/app/(auth)/dashboard/components/LowStockPage";
import { withRole } from "@/lib/page-guard";

async function page({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
	return <LowStockPage role='admin' tab={parseLowStockTab((await searchParams).tab)} />;
}

export default withRole(["ADMIN"], page);
