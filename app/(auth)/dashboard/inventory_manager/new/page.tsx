import React from "react";
import AddInventoryForm from "../../components/AddInventoryForm";
import { withRole } from "@/lib/page-guard";
import { listUnits } from "@/lib/inventory-units-server";
import { getItemGroupOptions } from "../../components/item-group-actions";

async function page() {
	return <AddInventoryForm groups={await getItemGroupOptions()} units={await listUnits()} />;
}

export default withRole(["INVENTORY_MANAGER"], page);