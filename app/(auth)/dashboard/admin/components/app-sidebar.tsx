import Link from "next/link";
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { lowStockCount } from "@/lib/low-stock";
import { pendingReturnCount } from "@/lib/inventory-return-count";
import { Home, PersonStanding, User, Building, Book, Cross, Check, AlertCircle, Package, Plus, ArrowUpCircle, Users, List, CalendarCheck, BellRing, Wallet, CalendarHeart, BadgeDollarSign, Receipt, Banknote, ClipboardList, Truck, PackageMinus, FolderTree, Undo2, PackageX, Ruler, FileBarChart } from "lucide-react";
import { LogoutForm } from "./LogoutForm";
import Image from "next/image";

const items = [
	{
		title: "All",
		url: "/dashboard/admin",
		icon: Home,
	},
	{
		title: "Complete",
		url: "/dashboard/admin/complete",
		icon: Check,
	},
	{
		title: "Incomplete",
		url: "/dashboard/admin/incomplete",
		icon: Cross,
	},
	{
		title: "Pending",
		url: "/dashboard/admin/pending",
		icon: AlertCircle,
	},
	{
		title: "Employees",
		url: "/dashboard/admin/employees",
		icon: User,
	},
	{
		title: "Customers",
		url: "/dashboard/admin/customers",
		icon: PersonStanding,
	},
	{
		title: "Buildings",
		url: "/dashboard/admin/buildings",
		icon: Building,
	},
	{
		title: "Reports",
		url: "/dashboard/admin/reports",
		icon: Book,
	},
];

const privateComplaintItems = [
	{
		title: "All",
		url: "/dashboard/admin/allIsPrivate",
		icon: Home,
	},
	{
		title: "Complete",
		url: "/dashboard/admin/completeIsPrivate",
		icon: Check,
	},
	{
		title: "Incomplete",
		url: "/dashboard/admin/incompleteIsPrivate",
		icon: Cross,
	},
	{
		title: "Pending",
		url: "/dashboard/admin/pendingIsPrivate",
		icon: AlertCircle,
	},
	{
		title: "Earnings",
		url: "/dashboard/admin/private-earnings",
		icon: Banknote,
	},
];

const inventoryItems = [
	{
		title: "All Items",
		url: "/dashboard/admin/inventory",
		icon: Package,
	},
	{
		title: "Item Groups",
		url: "/dashboard/admin/inventory/groups",
		icon: FolderTree,
	},
	{
		title: "Units",
		url: "/dashboard/admin/inventory/units",
		icon: Ruler,
	},
	{
		title: "Low Stock",
		url: "/dashboard/admin/inventory/low-stock",
		icon: PackageMinus,
		lowStockBadge: true,
	},
	{
		title: "Transactions",
		url: "/dashboard/admin/inventory/transactions",
		icon: List,
	},
	{
		title: "Usage by Building",
		url: "/dashboard/admin/inventory/usage-report",
		icon: Building,
	},
	{
		title: "Restock",
		url: "/dashboard/admin/inventory/restock/0",
		icon: ArrowUpCircle,
	},
	{
		title: "Restock Costs",
		url: "/dashboard/admin/inventory/restock-costs",
		icon: Receipt,
	},
	{
		title: "Purchase Orders",
		url: "/dashboard/admin/inventory/purchase-orders",
		icon: ClipboardList,
	},
	{
		title: "Purchase Returns",
		url: "/dashboard/admin/inventory/purchase-returns",
		icon: PackageX,
	},
	{
		title: "Suppliers",
		url: "/dashboard/admin/inventory/suppliers",
		icon: Truck,
	},
	{
		title: "New Item",
		url: "/dashboard/admin/inventory/new",
		icon: Plus,
	},
	{
		title: "Requests",
		url: "/dashboard/admin/inventory/requests",
		icon: Users,
	},
	{
		title: "Returns",
		url: "/dashboard/admin/inventory/returns",
		icon: Undo2,
		returnsBadge: true,
	},
];

const hrItems = [
	{
		title: "Attendance",
		url: "/dashboard/admin/hr/attendance",
		icon: CalendarCheck,
	},
	{
		title: "Document Alerts",
		url: "/dashboard/admin/hr/alerts",
		icon: BellRing,
	},
	{
		title: "Salary Summary",
		url: "/dashboard/admin/hr/salary-summary",
		icon: Wallet,
	},
	{
		title: "Leave Requests",
		url: "/dashboard/admin/hr/leave",
		icon: CalendarHeart,
	},
	{
		title: "Leave Salary",
		url: "/dashboard/admin/hr/leave-salary",
		icon: BadgeDollarSign,
	},
	{
		title: "Technician Report",
		url: "/dashboard/admin/hr/technician-report",
		icon: FileBarChart,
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
					<SidebarGroupLabel>Dashboard</SidebarGroupLabel>
					<SidebarGroupContent>
						<SidebarMenu>
							{items.map((item) => (
								<SidebarMenuItem key={item.title}>
									<SidebarMenuButton asChild>
										<a href={item.url}>
											<item.icon />
											<span>{item.title}</span>
										</a>
									</SidebarMenuButton>
								</SidebarMenuItem>
							))}
						</SidebarMenu>
					</SidebarGroupContent>
				</SidebarGroup>
				<SidebarGroup>
					<SidebarGroupLabel>Private Complaints</SidebarGroupLabel>
					<SidebarGroupContent>
						<SidebarMenu>
							{privateComplaintItems.map((item) => (
								<SidebarMenuItem key={item.title}>
									<SidebarMenuButton asChild>
										<a href={item.url}>
											<item.icon />
											<span>{item.title}</span>
										</a>
									</SidebarMenuButton>
								</SidebarMenuItem>
							))}
						</SidebarMenu>
					</SidebarGroupContent>
				</SidebarGroup>
				<SidebarGroup>
					<SidebarGroupLabel>HR</SidebarGroupLabel>
					<SidebarGroupContent>
						<SidebarMenu>
							{hrItems.map((item) => (
								<SidebarMenuItem key={item.title}>
									<SidebarMenuButton asChild>
										<a href={item.url}>
											<item.icon />
											<span>{item.title}</span>
										</a>
									</SidebarMenuButton>
								</SidebarMenuItem>
							))}
						</SidebarMenu>
					</SidebarGroupContent>
				</SidebarGroup>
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
