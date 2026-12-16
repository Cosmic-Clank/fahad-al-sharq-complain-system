import Link from "next/link";
import Image from "next/image";
import { NavLink } from "@/components/NavLink";
import { SidebarCountBadge } from "../SidebarCountBadge";
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { lowStockCount } from "@/lib/low-stock";
import { pendingReturnCount } from "@/lib/inventory-return-count";
import { LogoutForm } from "./LogoutForm";
import type { NavBadge, NavGroup } from "./role-nav";

const BADGE_STYLE: Record<NavBadge, { className: string; titleSuffix: string }> = {
	lowStock: { className: "bg-red-600", titleSuffix: "item(s) at or below minimum" },
	returns: { className: "bg-amber-500", titleSuffix: "return(s) waiting" },
};

export async function AppSidebar({ groups }: { groups: NavGroup[] }) {
	// Badge counts for the first render, only for sidebars that show badges (admin, inventory manager);
	// SidebarCountBadge keeps them fresh after that.
	const hasBadges = groups.some((g) => g.items.some((i) => i.badge));
	const [lowStock, returns] = hasBadges ? await Promise.all([lowStockCount(), pendingReturnCount()]) : [0, 0];
	const initialCounts: Record<NavBadge, number> = { lowStock, returns };

	return (
		<Sidebar variant='inset' collapsible='icon'>
			<SidebarHeader>
				<SidebarMenu>
					<SidebarMenuItem>
						<SidebarMenuButton asChild className='data-[slot=sidebar-menu-button]:!p-1.5'>
							<Link href='/'>
								<Image width={5} height={5} alt='logo' src={"/favicon.png"} className='!size-5' />
								<span className='text-xl font-semibold bg-clip-text text-transparent bg-gradient-to-r from-blue-600 to-teal-500'>Fahad Al Sharq</span>
							</Link>
						</SidebarMenuButton>
					</SidebarMenuItem>
				</SidebarMenu>
			</SidebarHeader>
			<SidebarContent>
				{groups.map((group) => (
					<SidebarGroup key={group.label}>
						<SidebarGroupLabel>{group.label}</SidebarGroupLabel>
						<SidebarGroupContent>
							<SidebarMenu>
								{group.items.map((item) => (
									<SidebarMenuItem key={item.title}>
										<SidebarMenuButton asChild>
											<NavLink href={item.url}>
												<item.icon />
												<span>{item.title}</span>
											</NavLink>
										</SidebarMenuButton>
										{item.badge && <SidebarCountBadge kind={item.badge} initial={initialCounts[item.badge]} {...BADGE_STYLE[item.badge]} />}
									</SidebarMenuItem>
								))}
							</SidebarMenu>
						</SidebarGroupContent>
					</SidebarGroup>
				))}
			</SidebarContent>
			<SidebarFooter>
				<SidebarMenu>
					<SidebarMenuItem>
						<SidebarMenuButton asChild>
							<LogoutForm />
						</SidebarMenuButton>
					</SidebarMenuItem>
				</SidebarMenu>
			</SidebarFooter>
		</Sidebar>
	);
}
