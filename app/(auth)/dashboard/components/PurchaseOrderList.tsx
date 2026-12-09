import React from "react";
import Link from "next/link";
import { ClipboardList, Plus, Truck } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LinkRow } from "@/components/ui/link-row";
import { cn } from "@/lib/utils";
import { inventoryBasePath } from "@/lib/inventory-paths";
import { PO_FILTERS, PO_STATUS_LABELS, PO_STATUS_STYLES, type PoFilter } from "@/lib/purchase-orders";
import { getPurchaseOrderList } from "./purchase-order-actions";
import ListCapNotice from "./ListCapNotice";
import prismaClient from "@/lib/prisma";
import InventoryExportButtons from "./InventoryExportButtons";

const aed = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function parsePoFilter(value: string | undefined): PoFilter {
	return PO_FILTERS.some((f) => f.value === value) ? (value as PoFilter) : "all";
}

/** Shared server component: every purchase order with its status, filterable. Rendered by the admin and inventory_manager routes. */
export default async function PurchaseOrderList({ filter, supplierId, role }: { filter: PoFilter; supplierId?: number; role: "admin" | "inventory_manager" }) {
	const base = `${inventoryBasePath(role)}/purchase-orders`;
	const list = await getPurchaseOrderList(filter, supplierId);
	// Only reached after the role check above passed (the list is empty otherwise)
	const supplier = supplierId ? await prismaClient.supplier.findUnique({ where: { id: supplierId }, select: { name: true } }) : null;
	const query = (f: PoFilter) => {
		const p = new URLSearchParams();
		if (f !== "all") p.set("status", f);
		if (supplierId) p.set("supplier", String(supplierId));
		const s = p.toString();
		return s ? `${base}?${s}` : base;
	};

	return (
		<div className='p-4 space-y-4'>
			<div className='p-6 bg-white rounded-sm border-t-4 border-primary flex flex-wrap items-center justify-between gap-3'>
				<div>
					<div className='flex items-center gap-2'>
						<ClipboardList className='h-6 w-6 text-primary' />
						<h1 className='text-3xl font-bold'>Purchase Orders</h1>
					</div>
					<p className='text-gray-600 mt-1'>Orders to suppliers and what has been delivered on them.</p>
				</div>
				<div className='flex gap-2'>
					<Button asChild variant='outline' className='gap-2'>
						<Link href={`${inventoryBasePath(role)}/suppliers`}>
							<Truck className='h-4 w-4' />
							Suppliers
						</Link>
					</Button>
					<Button asChild className='gap-2'>
						<Link href={`${base}/new${supplierId ? `?supplier=${supplierId}` : ""}`}>
							<Plus className='h-4 w-4' />
							New Purchase Order
						</Link>
					</Button>
				</div>
			</div>

			{/* Summary */}
			<div className='grid gap-3 sm:grid-cols-4'>
				<Card className='p-4'>
					<p className='text-xs text-gray-500'>Drafts</p>
					<p className='text-2xl font-bold'>{list.counts.draft}</p>
				</Card>
				<Card className='p-4'>
					<p className='text-xs text-gray-500'>Open (waiting for delivery)</p>
					<p className='text-2xl font-bold text-blue-700'>{list.counts.open}</p>
				</Card>
				<Card className='p-4'>
					<p className='text-xs text-gray-500'>Overdue</p>
					<p className={cn("text-2xl font-bold", list.counts.overdue > 0 && "text-red-600")}>{list.counts.overdue}</p>
				</Card>
				<Card className='p-4'>
					<p className='text-xs text-gray-500'>Still to be delivered (at order prices)</p>
					<p className='text-2xl font-bold'>AED {aed(list.valueOnOrder)}</p>
				</Card>
			</div>

			{/* Filters */}
			<div className='flex flex-wrap items-center gap-2'>
				{PO_FILTERS.map((f) => (
					<Link
						key={f.value}
						href={query(f.value)}
						className={cn("rounded-full border px-3 py-1 text-sm", f.value === filter ? "bg-primary text-primary-foreground border-primary" : "bg-white hover:bg-gray-50")}>
						{f.label}
					</Link>
				))}
				{supplier && (
					<span className='ml-2 inline-flex items-center gap-2 text-sm text-gray-600'>
						Supplier: <span className='font-medium text-gray-900'>{supplier.name}</span>
						<Link href={filter === "all" ? base : `${base}?status=${filter}`} className='text-primary underline'>
							Show all suppliers
						</Link>
					</span>
				)}
				<div className='ml-auto'>
					<InventoryExportButtons request={{ kind: "purchase-orders", status: filter, supplier: supplierId }} />
				</div>
			</div>

			<ListCapNotice noun='orders' shown={list.rows.length} total={list.matching} hint='Use the status or supplier filter to find the others, or download the list as Excel.' />

			<Card className='p-0 overflow-hidden'>
				<div className='overflow-x-auto'>
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>Order</TableHead>
								<TableHead>Supplier</TableHead>
								<TableHead>Status</TableHead>
								<TableHead className='text-right'>Items</TableHead>
								<TableHead className='text-right'>Total (AED)</TableHead>
								<TableHead>Delivery by</TableHead>
								<TableHead>Created</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{list.rows.length === 0 ? (
								<TableRow>
									<TableCell colSpan={7} className='text-center text-muted-foreground py-8'>
										No purchase orders here yet.
									</TableCell>
								</TableRow>
							) : (
								list.rows.map((r) => (
									<LinkRow href={`${base}/${r.id}`} key={r.id}>
										<TableCell>
											<Link href={`${base}/${r.id}`} className='font-semibold text-primary hover:underline' translate='no'>
												{r.number}
											</Link>
										</TableCell>
										<TableCell className='font-medium'>{r.supplierName}</TableCell>
										<TableCell>
											<Badge className={PO_STATUS_STYLES[r.status]}>{PO_STATUS_LABELS[r.status]}</Badge>
										</TableCell>
										<TableCell className='text-right text-sm whitespace-nowrap'>
											{r.status === "PARTIALLY_RECEIVED" || r.status === "CLOSED" ? `${r.itemsReceived} of ${r.itemCount} items fully delivered` : r.itemCount}
										</TableCell>
										<TableCell className='text-right font-medium whitespace-nowrap'>
											{r.total !== null ? aed(r.total) : <span className='text-gray-400'>—</span>}
											{r.total !== null && r.hasUnpricedLines && <span className='block text-xs font-normal text-gray-500'>some items unpriced</span>}
										</TableCell>
										<TableCell className='text-sm whitespace-nowrap'>
											{r.expectedDate ? (
												<span className={r.overdue ? "text-red-600 font-medium" : undefined}>
													{r.expectedDate}
													{r.overdue && " · overdue"}
												</span>
											) : (
												<span className='text-gray-400'>—</span>
											)}
										</TableCell>
										<TableCell className='text-sm text-gray-600 whitespace-nowrap'>{r.createdAt.slice(0, 10)}</TableCell>
									</LinkRow>
								))
							)}
						</TableBody>
					</Table>
				</div>
			</Card>
		</div>
	);
}
