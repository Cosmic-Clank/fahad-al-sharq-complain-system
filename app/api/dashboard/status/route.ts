// Background status for the dashboard chrome: the notification bell (unread count +
// latest few) and the warehouse sidebar badges (low stock, pending returns).
//
// A plain GET route, not a server action, on purpose: Next.js runs server actions
// through the router's queue, so a background poll that is still running when the
// user clicks a link makes Next re-render the new page a second time afterwards.
// A fetch to this route never touches the router.
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/authz";
import { lowStockCount } from "@/lib/low-stock";
import { pendingReturnCount } from "@/lib/inventory-return-count";
import { getNotificationSummary } from "@/app/(auth)/dashboard/components/notification-actions";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET() {
	const actor = await requireRole(["ADMIN", "EMPLOYEE", "INVENTORY_MANAGER", "HR_MANAGER"]);
	if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });

	const warehouse = actor.role === "ADMIN" || actor.role === "INVENTORY_MANAGER";
	const [summary, lowStock, returns] = await Promise.all([
		getNotificationSummary(),
		warehouse ? lowStockCount() : Promise.resolve(0),
		warehouse ? pendingReturnCount() : Promise.resolve(0),
	]);
	return NextResponse.json({ ...summary, badges: warehouse ? { lowStock, returns } : null }, { headers: NO_STORE });
}
