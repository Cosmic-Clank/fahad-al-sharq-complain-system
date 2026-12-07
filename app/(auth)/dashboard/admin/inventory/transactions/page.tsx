import { withRole } from "@/lib/page-guard";
import InventoryTransactionsPage from "@/app/(auth)/dashboard/components/InventoryTransactionsPage";

type Props = { searchParams?: Promise<{ type?: string; request?: string }> };

export default withRole(["ADMIN"], function AdminTransactions({ searchParams }: Props) {
	return <InventoryTransactionsPage searchParams={searchParams} role='admin' />;
});
