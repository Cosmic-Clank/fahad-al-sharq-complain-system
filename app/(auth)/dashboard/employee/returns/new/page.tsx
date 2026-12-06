import { withRole } from "@/lib/page-guard";
import { ReturnForm } from "../../../components/ReturnForm";
import { getMyReturnableStock } from "../../../components/inventory-return-actions";

async function page() {
	const stock = await getMyReturnableStock();
	return (
		<ReturnForm
			mode='technician'
			doneHref='/dashboard/employee/returns'
			technicians={[
				{
					id: 0,
					name: "Me",
					items: stock.filter((s) => s.returnable > 0).map((s) => ({ inventoryId: s.inventoryId, itemName: s.itemName, itemCode: s.itemCode, unit: s.unit, available: s.returnable })),
				},
			]}
		/>
	);
}

export default withRole(["EMPLOYEE"], page);
