import React from "react";
import ItemGroupsPage from "@/app/(auth)/dashboard/components/ItemGroupsPage";
import { withRole } from "@/lib/page-guard";

async function page() {
	return <ItemGroupsPage role='admin' />;
}

export default withRole(["ADMIN"], page);
