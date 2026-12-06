import React from "react";
import AddInventoryForm from "../../../components/AddInventoryForm";
import { withRole } from "@/lib/page-guard";
import { getItemGroupOptions } from "../../../components/item-group-actions";

async function page() {
	return <AddInventoryForm role='admin' groups={await getItemGroupOptions()} />;
}

export default withRole(["ADMIN"], page);