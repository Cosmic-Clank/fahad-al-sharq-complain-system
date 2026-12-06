import React from "react";
import InventoryTable from "../components/InventoryTable";
import { withRole } from "@/lib/page-guard";
import { parseItemSearch } from "@/lib/item-search";

async function page({ searchParams }: { searchParams: Promise<{ group?: string; q?: string }> }) {
	const sp = await searchParams;
	return <InventoryTable role='inventory_manager' initialGroup={sp.group} initialQuery={parseItemSearch(sp.q)} />;
}

export default withRole(["INVENTORY_MANAGER"], page);
