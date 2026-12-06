import { withRole } from "@/lib/page-guard";
import { RecordReturnPage } from "@/app/(auth)/dashboard/components/ReturnsPage";

export default withRole(["INVENTORY_MANAGER"], () => <RecordReturnPage base='/dashboard/inventory_manager/returns' />);
