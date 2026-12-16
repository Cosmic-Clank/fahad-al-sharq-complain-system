"use client";

import * as React from "react";
import Link from "next/link";
import { useNavRouter } from "@/lib/use-nav-router";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import EmptyState from "@/components/EmptyState";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LinkRow } from "@/components/ui/link-row";
import { toast } from "@/lib/notify";
import { formatQty } from "@/lib/inventory-units";
import { inventoryBasePath } from "@/lib/inventory-paths";
import { poNumber } from "@/lib/purchase-orders";
import { LOW_STOCK_MESSAGES } from "@/lib/low-stock-shared";
import type { LowStockRow } from "./low-stock-actions";
import { ItemSearchBox } from "@/components/ItemSearchBox";
import { matchesItemSearch } from "@/lib/item-search";

/** Items at/below their minimum. Tick items and start a purchase order pre-filled with the suggested quantities. */
export default function LowStockTable({ rows: allRows, role }: { rows: LowStockRow[]; role: "admin" | "inventory_manager" }) {
	const router = useNavRouter();
	const [query, setQuery] = React.useState("");
	const rows = React.useMemo(() => (query ? allRows.filter((r) => matchesItemSearch(query, r.itemName, r.itemCode)) : allRows), [allRows, query]);
	const base = inventoryBasePath(role);
	// Items open orders already cover start unticked
	const [selected, setSelected] = React.useState<Set<number>>(() => new Set(rows.filter((r) => r.suggested > 0).map((r) => r.id)));

	const toggle = (id: number) =>
		setSelected((s) => {
			const next = new Set(s);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	const allTicked = rows.length > 0 && rows.every((r) => selected.has(r.id));
	const toggleAll = () => setSelected(allTicked ? new Set() : new Set(rows.map((r) => r.id)));

	const createOrder = () => {
		const ids = rows.filter((r) => selected.has(r.id)).map((r) => r.id);
		if (ids.length === 0) {
			toast.error(LOW_STOCK_MESSAGES.selectItems);
			return;
		}
		router.push(`${base}/purchase-orders/new?items=${ids.join(",")}`);
	};

	const tickedCount = rows.filter((r) => selected.has(r.id)).length;

	if (allRows.length === 0) {
		return (
			<EmptyState>
				No items are at or below their minimum stock level.{" "}
				<Link href={`${base}/low-stock?tab=minimums`} className='text-primary underline'>
					Set minimum levels
				</Link>
			</EmptyState>
		);
	}

	return (
		<Card className='p-0 overflow-hidden'>
			<div className='flex flex-wrap items-center justify-between gap-2 border-b p-3'>
				<p className='text-sm text-gray-600'>
					Suggested order = enough to reach twice the minimum, minus what is in stock and what open orders will still deliver.
				</p>
				<Button onClick={createOrder} className='gap-2' disabled={tickedCount === 0}>
					<Plus className='h-4 w-4' />
					Create purchase order <span translate='no'>({tickedCount})</span>
				</Button>
			</div>
			<div className='flex flex-wrap items-center gap-3 border-b p-3'>
				<ItemSearchBox value={query} onSearch={setQuery} className='w-full sm:w-96' />
				{query && (
					<span className='text-sm text-gray-600' aria-live='polite'>
						<span translate='no'>{rows.length}</span> item(s) match “<span translate='no'>{query}</span>”, only the items shown go into the order
					</span>
				)}
			</div>
			{rows.length === 0 && (
				<div className='flex flex-col items-center gap-3 p-8 text-gray-500'>
					<p>
						No items match “<span translate='no'>{query}</span>”.
					</p>
					<Button variant='outline' size='sm' onClick={() => setQuery("")}>
						Clear search
					</Button>
				</div>
			)}
			<div className='overflow-x-auto'>
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead className='w-10'>
								<input type='checkbox' className='h-4 w-4 accent-primary' checked={allTicked} onChange={toggleAll} aria-label='Select all' />
							</TableHead>
							<TableHead>Item</TableHead>
							<TableHead className='text-right'>In stock</TableHead>
							<TableHead className='text-right'>Minimum</TableHead>
							<TableHead className='text-right'>Shortfall</TableHead>
							<TableHead>On order</TableHead>
							<TableHead className='text-right'>Suggested order</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{rows.map((r) => (
							<LinkRow href={`${base}/item/${r.id}`} key={r.id} className={selected.has(r.id) ? "bg-amber-50/50" : undefined}>
								<TableCell>
									<input type='checkbox' className='h-4 w-4 accent-primary' checked={selected.has(r.id)} onChange={() => toggle(r.id)} aria-label={`Select ${r.itemName}`} />
								</TableCell>
								<TableCell>
									<Link href={`${base}/item/${r.id}`} className='font-medium text-gray-900 hover:underline'>
										{r.itemName}
									</Link>
									<div className='text-xs text-gray-500'>{[r.itemCode, r.category].filter(Boolean).join(" · ")}</div>
								</TableCell>
								<TableCell className={r.quantity <= 0 ? "text-right font-semibold text-red-600" : "text-right font-semibold text-amber-700"}>{formatQty(r.quantity, r.unit)}</TableCell>
								<TableCell className='text-right'>{formatQty(r.minQuantity, r.unit)}</TableCell>
								<TableCell className='text-right'>{r.shortfall > 0 ? formatQty(r.shortfall, r.unit) : "-"}</TableCell>
								<TableCell>
									{r.openOrders.length === 0 ? (
										<span className='text-gray-400'>-</span>
									) : (
										<div className='space-y-0.5 text-sm'>
											{r.openOrders.map((o) => (
												<div key={o.id}>
													{formatQty(o.remaining, r.unit)} on{" "}
													<Link href={`${base}/purchase-orders/${o.id}`} className='text-primary hover:underline' translate='no'>
														{poNumber(o.id)}
													</Link>
												</div>
											))}
										</div>
									)}
								</TableCell>
								<TableCell className='text-right'>
									{r.suggested > 0 ? <span className='font-semibold'>{formatQty(r.suggested, r.unit)}</span> : <span className='text-xs text-green-700'>Covered by open orders</span>}
								</TableCell>
							</LinkRow>
						))}
					</TableBody>
				</Table>
			</div>
		</Card>
	);
}
