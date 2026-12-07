import React from "react";
import Link from "next/link";
import { Plus, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getInventoryReturnList, getTechniciansWithStock } from "./inventory-return-actions";
import ListCapNotice from "./ListCapNotice";
import { ReturnsClient } from "./ReturnsClient";
import { ReturnForm } from "./ReturnForm";

/** Returns from technicians, for the admin and the inventory manager (`base` = that role's returns page). */
export async function ReturnsListPage({ base }: { base: string }) {
	const { rows: returns, total } = await getInventoryReturnList();
	return (
		<div className='p-4 space-y-4'>
			<div className='p-6 bg-white rounded-sm border-t-4 border-primary'>
				<div className='flex flex-wrap items-center justify-between gap-2 mb-2'>
					<div className='flex items-center gap-2'>
						<Undo2 className='h-6 w-6 text-primary' />
						<h1 className='text-3xl font-bold'>Returns from Technicians</h1>
					</div>
					<Link href={`${base}/new`}>
						<Button className='flex items-center gap-2' data-testid='record-return'>
							<Plus className='h-4 w-4' />
							Record a Return
						</Button>
					</Link>
				</div>
				<p className='text-gray-600'>Confirm items technicians hand back to the warehouse, or record one yourself when they bring items to the counter.</p>
			</div>
			<ListCapNotice noun='returns' shown={returns.length} total={total} hint='Every pending return is always listed. Older received or rejected ones are not shown.' />
			<ReturnsClient returns={returns} />
		</div>
	);
}

/** Record a return at the counter for a technician. */
export async function RecordReturnPage({ base }: { base: string }) {
	const technicians = await getTechniciansWithStock();
	return (
		<ReturnForm
			mode='direct'
			doneHref={`${base}?range=all`}
			technicians={technicians.map((t) => ({
				id: t.id,
				name: t.fullName,
				items: t.items.map((i) => ({ inventoryId: i.inventoryId, itemName: i.itemName, itemCode: i.itemCode, unit: i.unit, available: i.held })),
			}))}
		/>
	);
}
