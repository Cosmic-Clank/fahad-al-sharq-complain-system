import { withRole } from "@/lib/page-guard";
import { ReturnsListPage } from "@/app/(auth)/dashboard/components/ReturnsPage";

export default withRole(["INVENTORY_MANAGER"], () => <ReturnsListPage base='/dashboard/inventory_manager/returns' />);
