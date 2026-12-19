// Shared (client + server) bits of the notification system: where each role's
// dashboard lives and how each kind of notification is shown.
import type { Role } from "@/app/generated/prisma";

/** Each role's dashboard root; its notifications page is `${base}/notifications`. */
export function dashboardBasePath(role: Role | string): string {
	switch (role) {
		case "ADMIN":
			return "/dashboard/admin";
		case "INVENTORY_MANAGER":
			return "/dashboard/inventory_manager";
		case "HR_MANAGER":
			return "/dashboard/hr_manager";
		default:
			return "/dashboard/employee";
	}
}

/** Where each role's inventory pages live (admin nests them under /inventory). */
export function inventoryBaseForRole(role: Role | string): string | null {
	if (role === "ADMIN") return "/dashboard/admin/inventory";
	if (role === "INVENTORY_MANAGER") return "/dashboard/inventory_manager";
	return null;
}

/**
 * Known notification kinds. `type` is stored as text so a new kind needs no migration:
 * add it here for its label and colour; unknown types fall back to "General".
 */
export const NOTIFICATION_TYPES: Record<string, { label: string; tone: "info" | "warning" | "danger" | "success" }> = {
	GENERAL: { label: "General", tone: "info" },
	LOW_STOCK: { label: "Low stock", tone: "warning" },
	INVENTORY_REQUEST: { label: "Inventory request", tone: "info" },
	INVENTORY_RETURN: { label: "Inventory return", tone: "info" },
	EMPLOYEE_INQUIRY: { label: "Inquiry", tone: "info" },
	INQUIRY_REPLY: { label: "Inquiry reply", tone: "success" },
};

/** Where each role reviews technicians' inventory requests (null for roles that don't). */
export function inventoryRequestsPathForRole(role: Role | string): string | null {
	if (role === "ADMIN") return "/dashboard/admin/inventory/requests";
	if (role === "INVENTORY_MANAGER") return "/dashboard/inventory_manager/employees/requests";
	return null;
}

export function notificationTypeInfo(type: string) {
	return NOTIFICATION_TYPES[type] ?? NOTIFICATION_TYPES.GENERAL;
}

/** Messages shown by the notification UI (keep in sync with lib/messages-ar.ts). */
export const NOTIFICATION_MESSAGES = {
	allRead: "All notifications marked as read.",
	failed: "Something went wrong. Please try again.",
} as const;
