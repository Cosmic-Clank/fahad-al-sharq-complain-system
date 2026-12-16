// Where each role's dashboard lives. Used by /login and /dashboard to send a signed-in
// user to their own dashboard (an unknown role gets null: show the login form / Access Denied).
import type { Role } from "@/app/generated/prisma";

const ROLE_HOME: Record<Role, string> = {
	ADMIN: "/dashboard/admin",
	EMPLOYEE: "/dashboard/employee",
	INVENTORY_MANAGER: "/dashboard/inventory_manager",
	HR_MANAGER: "/dashboard/hr_manager",
};

export function roleHome(role: string | null | undefined): string | null {
	return role && Object.hasOwn(ROLE_HOME, role) ? ROLE_HOME[role as Role] : null;
}
