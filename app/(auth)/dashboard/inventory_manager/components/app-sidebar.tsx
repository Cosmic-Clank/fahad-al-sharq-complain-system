import Link from "next/link";
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { lowStockCount } from "@/lib/low-stock";
import { pendingReturnCount } from "@/lib/inventory-return-count";
import { Package, Plus, ArrowUpCircle, Users, List, Building, Receipt, ClipboardList, Truck, PackageMinus, FolderTree, Undo2, PackageX, Ruler } from "lucide-react";
import { LogoutForm } from "./LogoutForm";
import Image from "next/image";

const inventoryItems = [
	{
		title: "All Items",
		url: "/dashboard/inventory_manager",
		icon: Package,
	},
	{
		title: "Item Groups",
		url: "/dashboard/inventory_manager/groups",
		icon: FolderTree,
	},
	{
		title: "Units",
		url: "/dashboard/inventory_manager/units",
		icon: Ruler,
	},
	{
		title: "Low Stock",
		url: "/dashboard/inventory_manager/low-stock",
		icon: PackageMinus,
		lowStockBadge: true,
	},
	{
		title: "Transactions",
		url: "/dashboard/inventory_manager/transactions",
		icon: List,
	},
	{
		title: "Usage by Building",
		url: "/dashboard/inventory_manager/usage-report",
		icon: Building,
	},
	{
		title: "Restock",
		url: "/dashboard/inventory_manager/restock/0",
		icon: ArrowUpCircle,
	},
	{
		title: "Restock Costs",
		url: "/dashboard/inventory_manager/restock-costs",
		icon: Receipt,
	},
	{
		title: "Purchase Orders",
		url: "/dashboard/inventory_manager/purchase-orders",
		icon: ClipboardList,
	},
	{
		title: "Purchase Returns",
		url: "/dashboard/inventory_manager/purchase-returns",
		icon: PackageX,
	},
	{
		title: "Suppliers",
		url: "/dashboard/inventory_manager/suppliers",
		icon: Truck,
	},
	{
		title: "New Item",
		url: "/dashboard/inventory_manager/new",
		icon: Plus,
	},
];

const employeeItems = [
	{
		title: "Requests",
		url: "/dashboard/inventory_manager/employees/requests",
		icon: Users,
	},
	{
		title: "Returns",
		url: "/dashboard/inventory_manager/returns",
		icon: Undo2,
		returnsBadge: true,
	},
];

export async function AppSidebar() {
	// Items at/below their minimum stock level — red badge on "Low Stock"
	const lowCount = await lowStockCount();
	// technician returns waiting for the warehouse — amber badge on "Returns"
	const returnsCount = await pendingReturnCount();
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
				<SidebarGroup>
					<SidebarGroupLabel>Inventory</SidebarGroupLabel>
					<SidebarGroupContent>
						<SidebarMenu>
							{inventoryItems.map((item) => (
								<SidebarMenuItem key={item.title}>
									<SidebarMenuButton asChild>
										<a href={item.url}>
											<item.icon />
											<span>{item.title}</span>
										</a>
									</SidebarMenuButton>
									{"lowStockBadge" in item && lowCount > 0 && (
										<SidebarMenuBadge
											className='bg-red-600 text-white peer-hover/menu-button:text-white peer-data-[active=true]/menu-button:text-white'
											translate='no'
											title={`${lowCount} item(s) at or below minimum`}>
											{lowCount}
										</SidebarMenuBadge>
									)}
								</SidebarMenuItem>
							))}
						</SidebarMenu>
					</SidebarGroupContent>
				</SidebarGroup>
				<SidebarGroup>
					<SidebarGroupLabel>Employees</SidebarGroupLabel>
					<SidebarGroupContent>
						<SidebarMenu>
							{employeeItems.map((item) => (
								<SidebarMenuItem key={item.title}>
									<SidebarMenuButton asChild>
										<a href={item.url}>
											<item.icon />
											<span>{item.title}</span>
										</a>
									</SidebarMenuButton>
									{"returnsBadge" in item && returnsCount > 0 && (
										<SidebarMenuBadge
											className='bg-amber-500 text-white peer-hover/menu-button:text-white peer-data-[active=true]/menu-button:text-white'
											translate='no'
											title={`${returnsCount} return(s) waiting`}>
											{returnsCount}
										</SidebarMenuBadge>
									)}
								</SidebarMenuItem>
							))}
						</SidebarMenu>
					</SidebarGroupContent>
				</SidebarGroup>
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
