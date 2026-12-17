import React, { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle, Boxes, Plus } from "lucide-react";
import PageHeader from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import CustomInventoryDataTable from "./inventory-data-table";
import prismaClient from "@/lib/prisma";
import { CUSTOM_UNIT_SELECT, unitRef } from "@/lib/inventory-units";
import { dubaiDateString } from "@/lib/dubai-time";
import { inventoryBasePath } from "@/lib/inventory-paths";
import { isLowStock } from "@/lib/low-stock-shared";
import { pathMap } from "@/lib/item-groups";
import { getItemGroups } from "./item-group-actions";
import { LoadingStatus, TableSkeleton, FiltersSkeleton } from "@/components/skeletons/parts";

function InventoryTable({ role = "inventory_manager", initialGroup, initialQuery }: { role?: string; /** ?group= from the URL: a group id, or "none" for ungrouped items */ initialGroup?: string; /** ?q= from the URL (already validated by parseItemSearch) */ initialQuery?: string }) {
	// The strip needs no data, so it shows at once; the items and groups are fetched together below it
	return (
		<div className='p-4 space-y-4'>
			<PageHeader
				icon={Boxes}
				title='All Items'
				description='Every item in the store with its stock level. Click a row to open the item.'
				action={
					<Button asChild className='gap-2'>
						<Link href={`${inventoryBasePath(role)}/new`}>
							<Plus className='h-4 w-4' />
							New Item
						</Link>
					</Button>
				}
			/>
			<Suspense
				fallback={
					<LoadingStatus className='space-y-4'>
						<FiltersSkeleton fields={3} />
						<TableSkeleton rows={8} cols={8} />
					</LoadingStatus>
				}>
				<ItemsBody role={role} initialGroup={initialGroup} initialQuery={initialQuery} />
			</Suspense>
		</div>
	);
}

async function ItemsBody({ role, initialGroup, initialQuery }: { role: string; initialGroup?: string; initialQuery?: string }) {
	const [data, groups] = await Promise.all([
		prismaClient.inventory.findMany({
			include: { customUnit: { select: CUSTOM_UNIT_SELECT } },
			orderBy: {
				createdAt: "desc",
			},
		}),
		getItemGroups(),
	]);
	const paths = pathMap(groups);

	const formattedData = data.map((item) => ({
		id: String(item.id),
		itemName: item.itemName,
		itemCode: item.itemCode || "-",
		category: item.category || "-",
		groupId: item.groupId,
		groupPath: item.groupId !== null ? (paths.get(item.groupId) ?? "-") : "-",
		description: item.description || "-",
		quantity: item.quantity,
		unit: unitRef(item),
		minQuantity: item.minQuantity,
		low: isLowStock(item.quantity, item.minQuantity),
		unitPrice: item.unitPrice ? `AED ${item.unitPrice.toFixed(2)}` : "-",
		unitPriceValue: item.unitPrice ? item.unitPrice : null,
		supplier: item.supplier || "-",
		location: item.location || "-",
		division: item.division === "DUBAI" ? "Dubai" : "Sharjah",
		imageUrl: item.imageUrl || "-",
		createdAt: dubaiDateString(item.createdAt),
		updatedAt: dubaiDateString(item.updatedAt),
		createdAtISO: item.createdAt.toISOString(),
		updatedAtISO: item.updatedAt.toISOString(),
	}));

	const lowCount = formattedData.filter((i) => i.low).length;

	return (
		<>
			{lowCount > 0 && (
				<div className='flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-amber-900'>
					<span className='flex items-center gap-2 text-sm'>
						<AlertTriangle className='h-4 w-4 shrink-0' />
						<span>
							<span translate='no'>{lowCount}</span> item(s) at or below their minimum stock level.
						</span>
					</span>
					<Link href={`${inventoryBasePath(role)}/low-stock`} className='text-sm font-medium underline'>
						View low stock
					</Link>
				</div>
			)}
			<CustomInventoryDataTable data={formattedData} role={role} groups={groups} initialGroup={initialGroup} initialQuery={initialQuery ?? ""} />
		</>
	);
}

export default InventoryTable;
