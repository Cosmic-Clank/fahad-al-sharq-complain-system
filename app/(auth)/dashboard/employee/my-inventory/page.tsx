import React from "react";
import { auth } from "@/auth";
import prismaClient from "@/lib/prisma";
import { Card } from "@/components/ui/card";
import { PackageOpen, Package, Undo2 } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { formatQty, QTY_EPSILON , UNIT_SELECT } from "@/lib/inventory-units";
import { withRole } from "@/lib/page-guard";
import PageHeader from "@/components/PageHeader";
import EmptyState from "@/components/EmptyState";
import { getMyReturnableStock } from "../../components/inventory-return-actions";

async function page() {
	const session = await auth();
	const employeeId = Number(session?.user?.id);

	if (!employeeId) {
		return <div>Error: Could not get user information</div>;
	}

	const stock = await prismaClient.employeeInventory.findMany({
		where: { employeeId, quantity: { gt: QTY_EPSILON } },
		include: {
			inventory: {
				select: {
					itemName: true,
					itemCode: true,
					category: true,
					...UNIT_SELECT,
					imageUrl: true,
					division: true,
				},
			},
		},
		orderBy: { updatedAt: "desc" },
	});

	// quantity of each item that is already in one of this technician's pending returns
	const pendingReturn = new Map((await getMyReturnableStock()).filter((s) => s.inPendingReturns > 0).map((s) => [s.inventoryId, { qty: s.inPendingReturns, unit: s.unit }]));

	return (
		<div className="p-4 space-y-4">
			{/* Header */}
			<PageHeader
				icon={PackageOpen}
				title='My Stock'
				description='Items currently in your possession'
				action={
					stock.length > 0 ? (
						<Link href='/dashboard/employee/returns/new'>
							<Button variant='outline' className='gap-2' data-testid='return-to-warehouse'>
								<Undo2 className='h-4 w-4' />
								Return to warehouse
							</Button>
						</Link>
					) : undefined
				}
			/>

			{stock.length === 0 ? (
				<EmptyState
					icon={Package}
					action={
						<Link href='/dashboard/employee/inventory/request'>
							<Button variant='outline'>Make a Request</Button>
						</Link>
					}>
					No items in your inventory. Request items from the inventory manager to stock up.
				</EmptyState>
			) : (
				<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
					{stock.map((item) => (
						<Card key={item.id} className="p-4 flex flex-col gap-3">
							{/* Image */}
							<div className="flex items-center justify-center h-24 bg-gray-50 rounded-md border overflow-hidden">
								{item.inventory.imageUrl ? (
									<Image
										src={item.inventory.imageUrl}
										alt={item.inventory.itemName}
										width={96}
										height={96}
										className="object-contain h-full w-full"
									/>
								) : (
									<Package className="h-10 w-10 text-gray-300" />
								)}
							</div>

							{/* Details */}
							<div className="space-y-1">
								<p className="font-semibold text-gray-800 leading-tight">{item.inventory.itemName}</p>
								{item.inventory.itemCode && (
									<p className="text-xs text-gray-400">{item.inventory.itemCode}</p>
								)}
								{item.inventory.category && (
									<p className="text-xs text-gray-500">{item.inventory.category}</p>
								)}
							</div>

							{/* Quantity badge */}
							<div className="mt-auto pt-2 border-t border-gray-100 flex items-center justify-between">
								<span className="text-xs text-gray-500">In stock</span>
								<span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-sm font-bold bg-green-100 text-green-800">
									{formatQty(item.quantity, item.inventory)}
								</span>
							</div>
							{pendingReturn.has(item.inventoryId) && (
								<p className="text-xs text-amber-700">
									{formatQty(pendingReturn.get(item.inventoryId)!.qty, item.inventory)} in a pending return to the warehouse
								</p>
							)}
						</Card>
					))}
				</div>
			)}
		</div>
	);
}

export default withRole(["EMPLOYEE"], page);