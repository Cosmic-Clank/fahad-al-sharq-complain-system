import Link from "next/link";
import { NavLink } from "@/components/NavLink";
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { Users, CalendarCheck, BellRing, Wallet, CalendarHeart, BadgeDollarSign, FileBarChart } from "lucide-react";
import { LogoutForm } from "./LogoutForm";
import Image from "next/image";

const hrItems = [
	{
		title: "Employees",
		url: "/dashboard/hr_manager/employees",
		icon: Users,
	},
	{
		title: "Attendance",
		url: "/dashboard/hr_manager/attendance",
		icon: CalendarCheck,
	},
	{
		title: "Document Alerts",
		url: "/dashboard/hr_manager/alerts",
		icon: BellRing,
	},
	{
		title: "Salary Summary",
		url: "/dashboard/hr_manager/salary-summary",
		icon: Wallet,
	},
	{
		title: "Leave Requests",
		url: "/dashboard/hr_manager/leave",
		icon: CalendarHeart,
	},
	{
		title: "Leave Salary",
		url: "/dashboard/hr_manager/leave-salary",
		icon: BadgeDollarSign,
	},
	{
		title: "Technician Report",
		url: "/dashboard/hr_manager/technician-report",
		icon: FileBarChart,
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
					<SidebarGroupLabel>HR</SidebarGroupLabel>
					<SidebarGroupContent>
						<SidebarMenu>
							{hrItems.map((item) => (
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
