import React from "react";
import Link from "next/link";
import { ClipboardList, PackageMinus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { inventoryBasePath } from "@/lib/inventory-paths";
import { getLowStockRows, getMinimumRows } from "./low-stock-actions";
import LowStockTable from "./LowStockTable";
import MinimumStockTable from "./MinimumStockTable";
import InventoryExportButtons from "./InventoryExportButtons";

export type LowStockTab = "low" | "minimums";

export function parseLowStockTab(value: string | undefined): LowStockTab {
	return value === "minimums" ? "minimums" : "low";
}

/** Shared server component: items at/below their minimum, and a table to set minimums. Rendered by the admin and inventory_manager routes. */
export default async function LowStockPage({ role, tab }: { role: "admin" | "inventory_manager"; tab: LowStockTab }) {
	const base = inventoryBasePath(role);
	const pageUrl = `${base}/low-stock`;
	const [low, all] = await Promise.all([getLowStockRows(), tab === "minimums" ? getMinimumRows() : Promise.resolve(null)]);

	return (
		<div className='p-4 space-y-4'>
			<div className='p-6 bg-white rounded-sm border-t-4 border-primary flex flex-wrap items-center justify-between gap-3'>
				<div>
					<div className='flex items-center gap-2'>
						<PackageMinus className='h-6 w-6 text-primary' />
						<h1 className='text-3xl font-bold'>Low Stock</h1>
					</div>
					<p className='text-gray-600 mt-1'>Items at or below their minimum stock level, so they can be reordered before they run out.</p>
				</div>
				<Button asChild variant='outline' className='gap-2'>
					<Link href={`${base}/purchase-orders`}>
						<ClipboardList className='h-4 w-4' />
						Purchase Orders
					</Link>
				</Button>
			</div>

			<div className='flex flex-wrap items-center gap-2'>
				<Link
					href={pageUrl}
					className={cn("rounded-full border px-3 py-1 text-sm", tab === "low" ? "bg-primary text-primary-foreground border-primary" : "bg-white hover:bg-gray-50")}>
					Low stock <span translate='no'>({low.length})</span>
				</Link>
				<Link
					href={`${pageUrl}?tab=minimums`}
					className={cn("rounded-full border px-3 py-1 text-sm", tab === "minimums" ? "bg-primary text-primary-foreground border-primary" : "bg-white hover:bg-gray-50")}>
					Set minimums
				</Link>
				{tab === "low" && (
					<div className='ml-auto'>
						<InventoryExportButtons request={{ kind: "low-stock" }} />
					</div>
				)}
			</div>

			{tab === "low" ? <LowStockTable rows={low} role={role} /> : <MinimumStockTable rows={all ?? []} />}
		</div>
	);
}
