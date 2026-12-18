import React from "react";
import MultiRestockForm from "../../../components/MultiRestockForm";
import { getAllInventoryItems } from "../../../components/inventory-actions";
import { withRole } from "@/lib/page-guard";

// Restock of several items on one supplier invoice (one bill). A static segment, so it wins over restock/[id].
async function page() {
	const items = await getAllInventoryItems();
	return <MultiRestockForm items={items} role='inventory_manager' />;
}

export default withRole(["INVENTORY_MANAGER"], page);
