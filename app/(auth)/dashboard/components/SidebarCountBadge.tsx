"use client";
// Count badge on a warehouse sidebar item (Low Stock, Returns). The sidebar is drawn
// once and no longer reloads with every page, so the count comes from the server
// render first and then follows /api/dashboard/status (refreshed after every page
// change, every minute and on window focus — see lib/dashboard-status-client.ts).
import { SidebarMenuBadge } from "@/components/ui/sidebar";
import { useDashboardStatus } from "@/lib/dashboard-status-client";
import { cn } from "@/lib/utils";

export function SidebarCountBadge({ kind, initial, className, titleSuffix }: { kind: "lowStock" | "returns"; initial: number; className?: string; titleSuffix: string }) {
	const status = useDashboardStatus();
	const count = status?.badges?.[kind] ?? initial;
	if (count <= 0) return null;
	return (
		<SidebarMenuBadge className={cn("text-white peer-hover/menu-button:text-white peer-data-[active=true]/menu-button:text-white", className)} translate='no' title={`${count} ${titleSuffix}`}>
			{count}
		</SidebarMenuBadge>
	);
}
