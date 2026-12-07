import { withRole } from "@/lib/page-guard";
import InventoryTransactionsPage from "@/app/(auth)/dashboard/components/InventoryTransactionsPage";

type Props = { searchParams?: Promise<{ type?: string; request?: string }> };

export default withRole(["INVENTORY_MANAGER"], function ManagerTransactions({ searchParams }: Props) {
	return <InventoryTransactionsPage searchParams={searchParams} role='inventory_manager' />;
});
