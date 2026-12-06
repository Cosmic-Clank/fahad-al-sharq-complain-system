import React from "react";
import InventoryTable from "../components/InventoryTable";
import { withRole } from "@/lib/page-guard";

async function page({ searchParams }: { searchParams: Promise<{ group?: string }> }) {
	return <InventoryTable role='inventory_manager' initialGroup={(await searchParams).group} />;
}

export default withRole(["INVENTORY_MANAGER"], page);