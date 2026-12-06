import React from "react";
import NotificationsPage from "@/app/(auth)/dashboard/components/NotificationsPage";
import { withRole } from "@/lib/page-guard";

async function page({ searchParams }: { searchParams: Promise<{ filter?: string; page?: string }> }) {
	const sp = await searchParams;
	return <NotificationsPage base='/dashboard/inventory_manager' filter={sp.filter === "unread" ? "unread" : "all"} page={Number(sp.page) || 1} />;
}

export default withRole(["INVENTORY_MANAGER"], page);
