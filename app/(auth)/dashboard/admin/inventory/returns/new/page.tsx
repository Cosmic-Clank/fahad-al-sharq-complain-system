import { withRole } from "@/lib/page-guard";
import { RecordReturnPage } from "@/app/(auth)/dashboard/components/ReturnsPage";

export default withRole(["ADMIN"], () => <RecordReturnPage base='/dashboard/admin/inventory/returns' />);
