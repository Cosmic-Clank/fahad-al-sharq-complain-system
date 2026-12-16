// A technician's own stock (EmployeeInventory), for logging materials used on a job.
// Server only: the complaint page passes it to ComplaintInventoryForm.
import prismaClient from "./prisma";
import { flattenUnit, QTY_EPSILON, UNIT_SELECT, type UnitRef } from "./inventory-units";

export type EmployeeStockItem = {
	id: number;
	quantity: number;
	inventory: {
		id: number;
		itemName: string;
		itemCode: string | null;
		category: string | null;
		unit: UnitRef;
		imageUrl: string | null;
	};
};

/** The items `employeeId` holds (quantity above zero), by item name. Empty on a database error. */
export async function getEmployeeStock(employeeId: number): Promise<EmployeeStockItem[]> {
	try {
		const stock = await prismaClient.employeeInventory.findMany({
			where: { employeeId, quantity: { gt: QTY_EPSILON } },
			include: {
				inventory: {
					select: {
						id: true,
						itemName: true,
						itemCode: true,
						category: true,
						...UNIT_SELECT,
						imageUrl: true,
					},
				},
			},
			orderBy: { inventory: { itemName: "asc" } },
		});
		return stock.map((s) => {
			const inv = flattenUnit(s.inventory);
			return {
				id: s.id,
				quantity: s.quantity,
				inventory: { id: inv.id, itemName: inv.itemName, itemCode: inv.itemCode, category: inv.category, unit: inv.unit, imageUrl: inv.imageUrl },
			};
		});
	} catch (error) {
		console.error("Error fetching employee inventory:", error);
		return [];
	}
}
