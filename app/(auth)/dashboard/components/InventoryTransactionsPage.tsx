import React from "react";
import prismaClient from "@/lib/prisma";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Package } from "lucide-react";
import { formatQty, UNIT_SELECT } from "@/lib/inventory-units";
import { formatDubaiDateTime } from "@/lib/dubai-time";
import { formatYmd } from "@/lib/stock-adjustment";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { parseRequestFilter, signedQtyText, toTxnRequestLink, typeLabel, TXN_REQUEST_SELECT, TYPE_FILTERS } from "@/lib/inventory-transactions";
import { STOCK_LABEL } from "@/lib/inventory-request-building";
import { inventoryRequestLink, inventoryTransactionsPath } from "@/lib/inventory-paths";
import InventoryExportButtons from "./InventoryExportButtons";
import TxnRequestLinkBlock from "./TxnRequestLinkBlock";

/** Inventory transaction history (shared by the admin and inventory-manager dashboards). `role` builds the links to requests. */
export default async function InventoryTransactionsPage({ searchParams, role = "inventory_manager" }: { searchParams?: Promise<{ type?: string; request?: string }>; role?: "admin" | "inventory_manager" }) {
	const params = await searchParams;
	const requestedType = params?.type;
	const type = TYPE_FILTERS.find((f) => f.value !== "" && f.value === requestedType)?.value ?? "";
	// ?request=<id>: only the stock movement(s) that request caused (older movements were never linked to requests)
	const requestId = parseRequestFilter(params?.request);
	const transactions = await prismaClient.inventoryTransaction.findMany({
		...(type || requestId ? { where: { ...(type ? { transactionType: type } : {}), ...(requestId ? { requestId } : {}) } } : {}),
		orderBy: {
			createdAt: "desc",
		},
		include: {
			request: { select: TXN_REQUEST_SELECT },
			inventory: {
				select: {
					id: true,
					itemName: true,
					itemCode: true,
					...UNIT_SELECT,
				},
			},
			employee: {
				select: {
					id: true,
					fullName: true,
					username: true,
				},
			},
		},
	});

	const getTypeBadgeVariant = (type: string) => {
		switch (type) {
			case "ADD":
			case "RETURN":
				return "default";
			case "REMOVE":
			case "REQUEST":
			case "PURCHASE_RETURN":
				return "destructive";
			default:
				return "secondary";
		}
	};

	return (
		<div className='p-4 space-y-4'>
			<div className='p-6 bg-white rounded-sm border-t-4 border-primary'>
				<div className='flex items-center gap-2'>
					<Package className='h-6 w-6 text-primary' />
					<h1 className='text-3xl font-bold'>All Transactions</h1>
				</div>
				<p className='text-gray-600'>Plain view of all inventory transactions</p>
			</div>

			<Card className='p-6'>
					<div className='mb-4 flex flex-wrap items-center gap-2'>
						<span className='text-sm font-medium'>Type</span>
						{TYPE_FILTERS.map((f) => (
							<Link
								key={f.value || "all"}
								href={`?${[f.value ? `type=${f.value}` : "", requestId ? `request=${requestId}` : ""].filter(Boolean).join("&")}`}
								className={cn("rounded-full border px-3 py-1 text-sm", f.value === type ? "border-primary bg-primary text-primary-foreground" : "bg-white hover:bg-gray-50")}
							>
								{f.label}
							</Link>
						))}
						<div className='ml-auto'>
							<InventoryExportButtons request={{ kind: "transactions", type: type || undefined, request: requestId ?? undefined }} />
						</div>
					</div>
					{requestId && (
						<div className='mb-4 flex flex-wrap items-center gap-2 rounded border border-blue-200 bg-blue-50 px-3 py-2 text-sm' data-testid='request-filter-chip'>
							<span>
								Showing only the stock movement of request #{requestId}.
							</span>
							<Link href={inventoryRequestLink(role, requestId)} className='font-medium text-blue-700 underline'>View the request</Link>
							<Link href={inventoryTransactionsPath(role)} className='font-medium text-blue-700 underline'>Show all transactions</Link>
						</div>
					)}
					{transactions.length === 0 ? (
						<p className='text-sm text-gray-500'>{requestId ? "This request has no linked stock movement (it is not approved, or was approved before requests were linked to the history)." : type ? "No transactions of this type." : "No transactions recorded."}</p>
				) : (
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>Date</TableHead>
								<TableHead>Item</TableHead>
								<TableHead>Type</TableHead>
								<TableHead>Qty</TableHead>
								<TableHead>Employee / Recorded by</TableHead>
								<TableHead>Notes</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{transactions.map((txn) => (
								<TableRow key={txn.id}>
									<TableCell>{formatDubaiDateTime(txn.createdAt)}</TableCell>
									<TableCell>
										<div className='font-medium'>{txn.inventory?.itemName || "Unknown item"}</div>
										{txn.inventory?.itemCode ? (
											<div className='text-xs text-gray-500'>{txn.inventory.itemCode}</div>
										) : null}
									</TableCell>
									<TableCell>
										<Badge variant={getTypeBadgeVariant(txn.transactionType)}>{typeLabel(txn.transactionType)}</Badge>
									</TableCell>
									<TableCell className={txn.voidedAt ? "font-medium line-through text-gray-400" : "font-medium"}>
										{signedQtyText(txn.transactionType, txn.quantity, txn.inventory)}
									</TableCell>
									<TableCell>
										{txn.employee ? (
											<div>
												<div className='text-sm'>{txn.employee.fullName}</div>
												<div className='text-xs text-gray-500'>@{txn.employee.username}</div>
											</div>
										) : txn.recordedByName ? (
												<div className='text-sm'>{txn.recordedByName}</div>
											) : (
												<span className='text-xs text-gray-500'>-</span>
											)}
										</TableCell>
										<TableCell className='text-sm text-gray-500'>
											{txn.voidedAt && (
												<div className='text-xs text-red-700'>
													Voided {formatDubaiDateTime(txn.voidedAt)} by {txn.voidedByName ?? "—"}
													{txn.voidReason ? ` — ${txn.voidReason}` : ""}
												</div>
											)}
											{txn.editedAt && !txn.voidedAt && (
												<div className='text-xs text-amber-700'>
													Corrected {formatDubaiDateTime(txn.editedAt)} by {txn.editedByName ?? "—"}
													{txn.originalQuantity !== null ? ` (quantity was ${formatQty(txn.originalQuantity, txn.inventory)})` : ""}
												</div>
											)}
											{txn.transactionType === "ADJUST" ? (
												<div className='space-y-0.5'>
													{txn.quantityBefore !== null && txn.quantityAfter !== null && (
														<div className='font-medium text-gray-700'>
															{formatQty(txn.quantityBefore, txn.inventory)} → {formatQty(txn.quantityAfter, txn.inventory)}
														</div>
													)}
													<div>Reason: {txn.reason || "-"}</div>
													<div className='text-xs'>Adjustment date: {txn.adjustmentDate ? formatYmd(txn.adjustmentDate) : "-"}</div>
												</div>
											) : (
												txn.notes || "-"
											)}
											{(() => {
												const link = toTxnRequestLink(txn.request, STOCK_LABEL);
												return link ? <TxnRequestLinkBlock link={link} role={role} /> : null;
											})()}
										</TableCell>
								</TableRow>
							))}
						</TableBody>
					</Table>
				)}
			</Card>
		</div>
	);
}
