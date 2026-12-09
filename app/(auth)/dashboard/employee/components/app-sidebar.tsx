import Link from "next/link";
import { NavLink } from "@/components/NavLink";
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { AlertCircle, Book, BookUser, Check, Cross, Home, Package, PackageOpen, Plus, CalendarHeart, Undo2 } from "lucide-react";
import { LogoutForm } from "./LogoutForm";
import Image from "next/image";

const dashboardItems = [
	{
		title: "All",
		url: "/dashboard/employee",
		icon: Home,
	},
	{
		title: "Complete",
		url: "/dashboard/employee/complete",
		icon: Check,
	},
	{
		title: "Incomplete",
		url: "/dashboard/employee/incomplete",
		icon: Cross,
	},
	{
		title: "Pending",
		url: "/dashboard/employee/pending",
		icon: AlertCircle,
	},
	{
		title: "Reports",
		url: "/dashboard/employee/reports",
		icon: Book,
	},
];

const privateComplaintItems = [
	{
		title: "All",
		url: "/dashboard/employee/allIsPrivate",
		icon: Home,
	},
	{
		title: "Complete",
		url: "/dashboard/employee/completeIsPrivate",
		icon: Check,
	},
	{
		title: "Incomplete",
		url: "/dashboard/employee/incompleteIsPrivate",
		icon: Cross,
	},
	{
		title: "Pending",
		url: "/dashboard/employee/pendingIsPrivate",
		icon: AlertCircle,
	},
];

const inventoryItems = [
	{
		title: "My Stock",
		url: "/dashboard/employee/my-inventory",
		icon: PackageOpen,
	},
	{
		title: "My Requests",
		url: "/dashboard/employee/inventory",
		icon: Package,
	},
	{
		title: "New Request",
		url: "/dashboard/employee/inventory/request",
		icon: Plus,
	},
	{
		title: "Return Items",
		url: "/dashboard/employee/returns/new",
		icon: Undo2,
	},
	{
		title: "My Returns",
		url: "/dashboard/employee/returns",
		icon: Undo2,
	},
	{
		title: "My Passport",
		url: "/dashboard/employee/passport",
		icon: BookUser,
	},
	{
		title: "My Leave",
		url: "/dashboard/employee/leave",
		icon: CalendarHeart,
	},
];

export function AppSidebar() {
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
							{dashboardItems.map((item) => (
								<SidebarMenuItem key={item.title}>
									<SidebarMenuButton asChild>
										<NavLink href={item.url}>
											<item.icon />
											<span>{item.title}</span>
										</NavLink>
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
										<NavLink href={item.url}>
											<item.icon />
											<span>{item.title}</span>
										</NavLink>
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
										<NavLink href={item.url}>
											<item.icon />
											<span>{item.title}</span>
										</NavLink>
									</SidebarMenuButton>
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
