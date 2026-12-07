// Admin's inventory pages live under /dashboard/admin/inventory/*, while the
// inventory manager's live directly under /dashboard/inventory_manager/*.
// Shared inventory components must build links through this helper.
export function inventoryBasePath(role?: string): string {
	return role === "admin" ? "/dashboard/admin/inventory" : "/dashboard/inventory_manager";
}

/** The page listing inventory requests (approver view). `role` is "admin" or "inventory_manager". */
export function inventoryRequestsPath(role?: string): string {
	return role === "admin" ? "/dashboard/admin/inventory/requests" : "/dashboard/inventory_manager/employees/requests";
}

/** One request on the requests page: `?request=<id>` shows just that request (a line of a multi-item request shows its whole group). */
export function inventoryRequestLink(role: string | undefined, requestId: number): string {
	return `${inventoryRequestsPath(role)}?request=${requestId}`;
}

/** An item's page with its history. */
export function inventoryItemPath(role: string | undefined, itemId: number | string): string {
	return `${inventoryBasePath(role)}/item/${itemId}`;
}

/** Transactions list, optionally limited to the movement(s) one request caused. */
export function inventoryTransactionsPath(role: string | undefined, requestId?: number): string {
	const base = role === "admin" ? "/dashboard/admin/inventory/transactions" : "/dashboard/inventory_manager/transactions";
	return requestId ? `${base}?request=${requestId}` : base;
}
