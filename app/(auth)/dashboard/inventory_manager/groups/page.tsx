import React from "react";
import ItemGroupsPage from "@/app/(auth)/dashboard/components/ItemGroupsPage";
import { withRole } from "@/lib/page-guard";

async function page() {
	return <ItemGroupsPage role='inventory_manager' />;
}

export default withRole(["INVENTORY_MANAGER"], page);
