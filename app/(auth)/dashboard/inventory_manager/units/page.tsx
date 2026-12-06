import React from "react";
import UnitsPage from "@/app/(auth)/dashboard/components/UnitsPage";
import { withRole } from "@/lib/page-guard";

async function page() {
	return <UnitsPage />;
}

export default withRole(["INVENTORY_MANAGER"], page);
