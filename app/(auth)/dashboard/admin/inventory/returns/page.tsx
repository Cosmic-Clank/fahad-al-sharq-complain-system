import { withRole } from "@/lib/page-guard";
import { ReturnsListPage } from "@/app/(auth)/dashboard/components/ReturnsPage";

export default withRole(["ADMIN"], () => <ReturnsListPage base='/dashboard/admin/inventory/returns' />);
