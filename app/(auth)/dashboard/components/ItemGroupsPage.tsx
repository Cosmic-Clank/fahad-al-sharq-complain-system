import React from "react";
import prismaClient from "@/lib/prisma";
import ItemGroupsClient from "./ItemGroupsClient";
import { getItemGroups } from "./item-group-actions";

/** Item-group tree page shared by the admin and inventory-manager dashboards. */
export default async function ItemGroupsPage({ role }: { role: "admin" | "inventory_manager" }) {
	const [groups, ungroupedItems] = await Promise.all([getItemGroups(), prismaClient.inventory.count({ where: { groupId: null } })]);
	return <ItemGroupsClient groups={groups} ungroupedItems={ungroupedItems} role={role} />;
}
