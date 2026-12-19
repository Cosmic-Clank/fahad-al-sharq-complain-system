// The sidebar of every role: the quickest map of what each role can open.
// RoleLayout (one per role's layout.tsx) draws the shell from these settings.
import type { Role } from "@/app/generated/prisma";
import type { LucideIcon } from "lucide-react";
import {
	AlertCircle,
	ArrowUpCircle,
	Layers,
	BadgeDollarSign,
	Banknote,
	BellRing,
	Book,
	BookUser,
	Building,
	CalendarCheck,
	CalendarHeart,
	Check,
	ClipboardList,
	Cross,
	FileBarChart,
	FolderTree,
	Home,
	Inbox,
	List,
	MessageSquare,
	Package,
	PackageMinus,
	PackageOpen,
	PackageX,
	PersonStanding,
	Plus,
	Receipt,
	Ruler,
	Truck,
	Undo2,
	User,
	Users,
	Wallet,
} from "lucide-react";

/** Count badge next to a menu item: "lowStock" = red (items at or below minimum), "returns" = amber (technician returns waiting). */
export type NavBadge = "lowStock" | "returns";

export type NavItem = { title: string; url: string; icon: LucideIcon; badge?: NavBadge };
export type NavGroup = { label: string; items: NavItem[] };

export type RoleShellConfig = {
	/** Heading in the top bar. */
	title: string;
	/** Root of the role's pages (notifications live at `${base}/notifications`). */
	base: string;
	/** Sidebar width in Tailwind spacing units. */
	sidebarWidth: number;
	groups: NavGroup[];
};

const complaintItems = (base: string, suffix = "") => [
	{ title: "All", url: suffix ? `${base}/all${suffix}` : base, icon: Home },
	{ title: "Complete", url: `${base}/complete${suffix}`, icon: Check },
	{ title: "Incomplete", url: `${base}/incomplete${suffix}`, icon: Cross },
	{ title: "Pending", url: `${base}/pending${suffix}`, icon: AlertCircle },
];

const ADMIN = "/dashboard/admin";
const EMPLOYEE = "/dashboard/employee";
const INVENTORY_MANAGER = "/dashboard/inventory_manager";
const HR_MANAGER = "/dashboard/hr_manager";

export const ROLE_SHELLS: Record<Role, RoleShellConfig> = {
	ADMIN: {
		title: "Dashboard",
		base: ADMIN,
		sidebarWidth: 60,
		groups: [
			{
				label: "Dashboard",
				items: [
					...complaintItems(ADMIN),
					{ title: "Employees", url: `${ADMIN}/employees`, icon: User },
					{ title: "Customers", url: `${ADMIN}/customers`, icon: PersonStanding },
					{ title: "Buildings", url: `${ADMIN}/buildings`, icon: Building },
					{ title: "Reports", url: `${ADMIN}/reports`, icon: Book },
				],
			},
			{
				label: "Private Complaints",
				items: [...complaintItems(ADMIN, "IsPrivate"), { title: "Earnings", url: `${ADMIN}/private-earnings`, icon: Banknote }],
			},
			{
				label: "HR",
				items: [
					{ title: "Attendance", url: `${ADMIN}/hr/attendance`, icon: CalendarCheck },
					{ title: "Document Alerts", url: `${ADMIN}/hr/alerts`, icon: BellRing },
					{ title: "Salary Summary", url: `${ADMIN}/hr/salary-summary`, icon: Wallet },
					{ title: "Leave Requests", url: `${ADMIN}/hr/leave`, icon: CalendarHeart },
					{ title: "Leave Salary", url: `${ADMIN}/hr/leave-salary`, icon: BadgeDollarSign },
					{ title: "Technician Report", url: `${ADMIN}/hr/technician-report`, icon: FileBarChart },
					{ title: "Inquiries", url: `${ADMIN}/hr/inquiries`, icon: Inbox },
				],
			},
			{
				label: "Inventory",
				items: [
					{ title: "All Items", url: `${ADMIN}/inventory`, icon: Package },
					{ title: "Item Groups", url: `${ADMIN}/inventory/groups`, icon: FolderTree },
					{ title: "Units", url: `${ADMIN}/inventory/units`, icon: Ruler },
					{ title: "Low Stock", url: `${ADMIN}/inventory/low-stock`, icon: PackageMinus, badge: "lowStock" },
					{ title: "Transactions", url: `${ADMIN}/inventory/transactions`, icon: List },
					{ title: "Usage by Building", url: `${ADMIN}/inventory/usage-report`, icon: Building },
					{ title: "Restock", url: `${ADMIN}/inventory/restock/0`, icon: ArrowUpCircle },
					{ title: "Restock Several", url: `${ADMIN}/inventory/restock/multiple`, icon: Layers },
					{ title: "Restock Costs", url: `${ADMIN}/inventory/restock-costs`, icon: Receipt },
					{ title: "Purchase Orders", url: `${ADMIN}/inventory/purchase-orders`, icon: ClipboardList },
					{ title: "Purchase Returns", url: `${ADMIN}/inventory/purchase-returns`, icon: PackageX },
					{ title: "Suppliers", url: `${ADMIN}/inventory/suppliers`, icon: Truck },
					{ title: "New Item", url: `${ADMIN}/inventory/new`, icon: Plus },
					{ title: "Requests", url: `${ADMIN}/inventory/requests`, icon: Users },
					{ title: "Returns", url: `${ADMIN}/inventory/returns`, icon: Undo2, badge: "returns" },
				],
			},
		],
	},
	EMPLOYEE: {
		title: "Dashboard",
		base: EMPLOYEE,
		sidebarWidth: 72,
		groups: [
			{ label: "Dashboard", items: [...complaintItems(EMPLOYEE), { title: "Reports", url: `${EMPLOYEE}/reports`, icon: Book }] },
			{ label: "Private Complaints", items: complaintItems(EMPLOYEE, "IsPrivate") },
			{
				label: "Inventory",
				items: [
					{ title: "My Stock", url: `${EMPLOYEE}/my-inventory`, icon: PackageOpen },
					{ title: "My Requests", url: `${EMPLOYEE}/inventory`, icon: Package },
					{ title: "New Request", url: `${EMPLOYEE}/inventory/request`, icon: Plus },
					{ title: "Return Items", url: `${EMPLOYEE}/returns/new`, icon: Undo2 },
					{ title: "My Returns", url: `${EMPLOYEE}/returns`, icon: Undo2 },
					{ title: "My Passport", url: `${EMPLOYEE}/passport`, icon: BookUser },
					{ title: "My Leave", url: `${EMPLOYEE}/leave`, icon: CalendarHeart },
					{ title: "My Inquiries", url: `${EMPLOYEE}/inquiries`, icon: MessageSquare },
				],
			},
		],
	},
	INVENTORY_MANAGER: {
		title: "Inventory Dashboard",
		base: INVENTORY_MANAGER,
		sidebarWidth: 60,
		groups: [
			{
				label: "Inventory",
				items: [
					{ title: "All Items", url: INVENTORY_MANAGER, icon: Package },
					{ title: "Item Groups", url: `${INVENTORY_MANAGER}/groups`, icon: FolderTree },
					{ title: "Units", url: `${INVENTORY_MANAGER}/units`, icon: Ruler },
					{ title: "Low Stock", url: `${INVENTORY_MANAGER}/low-stock`, icon: PackageMinus, badge: "lowStock" },
					{ title: "Transactions", url: `${INVENTORY_MANAGER}/transactions`, icon: List },
					{ title: "Usage by Building", url: `${INVENTORY_MANAGER}/usage-report`, icon: Building },
					{ title: "Restock", url: `${INVENTORY_MANAGER}/restock/0`, icon: ArrowUpCircle },
					{ title: "Restock Several", url: `${INVENTORY_MANAGER}/restock/multiple`, icon: Layers },
					{ title: "Restock Costs", url: `${INVENTORY_MANAGER}/restock-costs`, icon: Receipt },
					{ title: "Purchase Orders", url: `${INVENTORY_MANAGER}/purchase-orders`, icon: ClipboardList },
					{ title: "Purchase Returns", url: `${INVENTORY_MANAGER}/purchase-returns`, icon: PackageX },
					{ title: "Suppliers", url: `${INVENTORY_MANAGER}/suppliers`, icon: Truck },
					{ title: "New Item", url: `${INVENTORY_MANAGER}/new`, icon: Plus },
				],
			},
			{
				label: "Employees",
				items: [
					{ title: "Requests", url: `${INVENTORY_MANAGER}/employees/requests`, icon: Users },
					{ title: "Returns", url: `${INVENTORY_MANAGER}/returns`, icon: Undo2, badge: "returns" },
					{ title: "My Inquiries", url: `${INVENTORY_MANAGER}/inquiries`, icon: MessageSquare },
				],
			},
		],
	},
	HR_MANAGER: {
		title: "HR Dashboard",
		base: HR_MANAGER,
		sidebarWidth: 60,
		groups: [
			{
				label: "HR",
				items: [
					{ title: "Employees", url: `${HR_MANAGER}/employees`, icon: Users },
					{ title: "Attendance", url: `${HR_MANAGER}/attendance`, icon: CalendarCheck },
					{ title: "Document Alerts", url: `${HR_MANAGER}/alerts`, icon: BellRing },
					{ title: "Salary Summary", url: `${HR_MANAGER}/salary-summary`, icon: Wallet },
					{ title: "Leave Requests", url: `${HR_MANAGER}/leave`, icon: CalendarHeart },
					{ title: "Leave Salary", url: `${HR_MANAGER}/leave-salary`, icon: BadgeDollarSign },
					{ title: "Technician Report", url: `${HR_MANAGER}/technician-report`, icon: FileBarChart },
					{ title: "Inquiries", url: `${HR_MANAGER}/inquiries`, icon: Inbox },
				],
			},
		],
	},
};
