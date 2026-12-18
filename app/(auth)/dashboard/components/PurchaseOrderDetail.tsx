import React from "react";
import Link from "next/link";
import { ArrowLeft, ClipboardList, ExternalLink, Truck } from "lucide-react";
import { Card } from "@/components/ui/card";
import PageHeader from "@/components/PageHeader";
import EmptyState from "@/components/EmptyState";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LinkRow } from "@/components/ui/link-row";
import { cn } from "@/lib/utils";
import { formatQty } from "@/lib/inventory-units";
import { inventoryBasePath } from "@/lib/inventory-paths";
import { DELIVERY_EDITABLE_STATUSES, OPEN_PO_STATUSES, PO_STATUS_LABELS, PO_STATUS_STYLES } from "@/lib/purchase-orders";
import { purchaseReturnNumber, RETURN_STATE_LABELS, returnState } from "@/lib/purchase-returns";
import { getPurchaseOrderDetail } from "./purchase-order-actions";
import PurchaseOrderButtons from "./PurchaseOrderButtons";
import ReceiveDeliveryForm from "./ReceiveDeliveryForm";
import DeliveryEditButtons from "./DeliveryEditButtons";
import ReplaceBillButton from "./ReplaceBillButton";
import { getPurchaseOrderReturnData } from "./purchase-return-actions";
import { ReturnToSupplierButton, VoidPurchaseReturnButton } from "./PurchaseReturnButtons";

const aed = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Shared server component: one purchase order, its deliveries, and the receive form while it is open. */
export default async function PurchaseOrderDetail({ id, role }: { id: number; role: "admin" | "inventory_manager" }) {
	const base = inventoryBasePath(role);
	const po = await getPurchaseOrderDetail(id);

	if (!po) {
		return (
			<div className='p-4'>
				<EmptyState>
					Purchase order not found.{" "}
					<Link href={`${base}/purchase-orders`} className='text-primary underline'>
						Back to purchase orders
					</Link>
				</EmptyState>
			</div>
		);
	}

	const { returns, deliveries: returnableDeliveries } = await getPurchaseOrderReturnData(po.id);
	const liveReturns = returns.filter((r) => !r.voided);
	// Returns don't change the order's status (it was received; what went back is shown next to it); see docs/ARCHITECTURE.md
	const sentBack = returnState(po.items);
	const canReturn = DELIVERY_EDITABLE_STATUSES.includes(po.status) && returnableDeliveries.some((d) => d.lines.some((l) => l.remaining > 0));
	const showReturned = po.items.some((i) => i.quantityReturned > 0);
	const isOpen = OPEN_PO_STATUSES.includes(po.status);
	const receivable = po.items
		.filter((i) => i.remaining > 0)
		.map((i) => ({ id: i.id, itemName: i.itemName, itemCode: i.itemCode, unit: i.unit, remaining: i.remaining, unitPrice: i.unitPrice, itemExists: i.inventoryId !== null }));
	const showReceived = po.status !== "DRAFT" && po.status !== "CANCELLED";

	return (
		<div className='p-4 space-y-4'>
			<Link href={`${base}/purchase-orders`} className='inline-flex items-center gap-1 text-sm text-gray-600 hover:text-primary'>
				<ArrowLeft className='h-4 w-4' /> All purchase orders
			</Link>

			<PageHeader
				icon={ClipboardList}
				title={<span translate='no'>{po.number}</span>}
				description={
					<>
						To <span className='font-medium text-gray-900'>{po.supplier.name}</span>
						{po.total !== null && (
							<>
								{" "}
								· AED {aed(po.total)}
								{po.hasUnpricedLines && " (some items unpriced)"}
							</>
						)}
					</>
				}
				meta={
					<div className='space-y-3'>
						<div className='flex flex-wrap items-center gap-2'>
							<Badge className={PO_STATUS_STYLES[po.status]}>{PO_STATUS_LABELS[po.status]}</Badge>
							{po.overdue && <Badge className='bg-red-100 text-red-700 hover:bg-red-100'>Overdue</Badge>}
							{sentBack !== "NONE" && (
								<Badge className='bg-orange-100 text-orange-800 hover:bg-orange-100' data-testid='return-state'>
									{RETURN_STATE_LABELS[sentBack]}
								</Badge>
							)}
						</div>
						<div className='flex flex-wrap items-center gap-2'>
							<PurchaseOrderButtons id={po.id} number={po.number} status={po.status} role={role} />
							{(canReturn || liveReturns.length > 0) && <ReturnToSupplierButton poId={po.id} poNumber={po.number} deliveries={returnableDeliveries} />}
						</div>
					</div>
				}
			/>

			<div className='grid gap-4 md:grid-cols-2'>
				<Card className='p-4 space-y-1 text-sm'>
					<div className='flex items-center gap-2 font-semibold mb-1'>
						<Truck className='h-4 w-4 text-gray-500' /> Supplier
						{!po.supplier.isActive && <Badge variant='secondary'>Inactive</Badge>}
					</div>
					<p className='font-medium'>{po.supplier.name}</p>
					{po.supplier.contactPerson && <p>{po.supplier.contactPerson}</p>}
					{po.supplier.phone && <p className='text-gray-600'>{po.supplier.phone}</p>}
					{po.supplier.email && <p className='text-gray-600'>{po.supplier.email}</p>}
					{po.supplier.address && <p className='text-gray-600'>{po.supplier.address}</p>}
					{po.supplier.trn && <p className='text-gray-600'>TRN: {po.supplier.trn}</p>}
					<Link href={`${base}/purchase-orders?supplier=${po.supplier.id}`} className='text-primary text-xs hover:underline'>
						All orders to this supplier
					</Link>
				</Card>
				<Card className='p-4 text-sm'>
					<p className='font-semibold mb-2'>History</p>
					<dl className='grid grid-cols-[130px_1fr] gap-y-1'>
						<dt className='text-gray-500'>Created</dt>
						<dd>
							{po.createdAt} by {po.createdByName}
						</dd>
						{po.orderedAt && (
							<>
								<dt className='text-gray-500'>Ordered</dt>
								<dd>
									{po.orderedAt} by {po.orderedByName ?? "-"}
								</dd>
							</>
						)}
						<dt className='text-gray-500'>Delivery by</dt>
						<dd className={cn(po.overdue && "text-red-600 font-medium")}>{po.expectedDate ?? "-"}</dd>
						{po.finishedAt && (
							<>
								<dt className='text-gray-500'>{PO_STATUS_LABELS[po.status]}</dt>
								<dd>
									{po.finishedAt} by {po.finishedByName ?? "-"}
									{po.finishReason && <span className='block text-gray-600'>Reason: {po.finishReason}</span>}
								</dd>
							</>
						)}
					</dl>
					{po.notes && (
						<div className='mt-3'>
							<p className='text-gray-500'>Notes</p>
							<p className='whitespace-pre-wrap'>{po.notes}</p>
						</div>
					)}
				</Card>
			</div>

			{/* Items */}
			<Card className='p-0 overflow-hidden'>
				<div className='px-4 py-3 bg-gray-50 border-b font-semibold'>Items</div>
				<div className='overflow-x-auto'>
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>Item</TableHead>
								<TableHead className='text-right'>Ordered</TableHead>
								{showReceived && <TableHead className='text-right'>Received</TableHead>}
								{showReceived && showReturned && <TableHead className='text-right'>Returned</TableHead>}
								{showReceived && <TableHead className='text-right'>Still due</TableHead>}
								<TableHead className='text-right'>Unit price (AED)</TableHead>
								<TableHead className='text-right'>Amount (AED)</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{po.items.map((i) => (
								<LinkRow href={i.inventoryId !== null ? `${base}/item/${i.inventoryId}` : null} key={i.id}>
									<TableCell>
										{i.inventoryId !== null ? (
											<Link href={`${base}/item/${i.inventoryId}`} className='font-medium hover:underline'>
												{i.itemName}
											</Link>
										) : (
											<span className='font-medium'>{i.itemName}</span>
										)}
										{i.itemCode && <span className='block text-xs text-gray-500'>{i.itemCode}</span>}
									</TableCell>
									<TableCell className='text-right whitespace-nowrap'>{formatQty(i.quantity, i.unit)}</TableCell>
									{showReceived && <TableCell className='text-right whitespace-nowrap'>{formatQty(i.quantityReceived, i.unit)}</TableCell>}
									{showReceived && showReturned && (
										<TableCell className='text-right whitespace-nowrap text-orange-700'>{i.quantityReturned > 0 ? formatQty(i.quantityReturned, i.unit) : <span className='text-gray-400'>-</span>}</TableCell>
									)}
									{showReceived && (
										<TableCell className={cn("text-right whitespace-nowrap", i.remaining > 0 ? "text-amber-700 font-medium" : "text-green-700")}>
											{i.remaining > 0 ? formatQty(i.remaining, i.unit) : "-"}
										</TableCell>
									)}
									<TableCell className='text-right'>{i.unitPrice !== null ? aed(i.unitPrice) : <span className='text-gray-400'>-</span>}</TableCell>
									<TableCell className='text-right font-medium'>{i.lineTotal !== null ? aed(i.lineTotal) : <span className='text-gray-400'>-</span>}</TableCell>
								</LinkRow>
							))}
							<TableRow className='bg-gray-50'>
								<TableCell colSpan={showReceived ? (showReturned ? 6 : 5) : 3} className='text-right font-semibold'>
									Total{po.hasUnpricedLines ? " of priced items" : ""}
								</TableCell>
								<TableCell className='text-right font-bold'>{aed(po.total ?? 0)}</TableCell>
							</TableRow>
						</TableBody>
					</Table>
				</div>
			</Card>

			{isOpen && receivable.length > 0 && <ReceiveDeliveryForm poId={po.id} lines={receivable} />}
			{po.status === "DRAFT" && (
				<Card className='p-4 text-sm text-gray-600 bg-blue-50 border-blue-200'>This is a draft. Download the PDF and send it to the supplier, then click &ldquo;Mark as Ordered&rdquo; to start receiving deliveries on it.</Card>
			)}

			{/* Deliveries */}
			{po.deliveries.length > 0 && (
				<Card className='p-0 overflow-hidden'>
					<div className='px-4 py-3 bg-gray-50 border-b font-semibold flex justify-between'>
						<span>Deliveries received</span>
						<span>Total cost (incl. VAT): AED {aed(po.receivedCost)}</span>
					</div>
					<div className='overflow-x-auto'>
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>Date</TableHead>
									<TableHead>Items</TableHead>
									<TableHead className='text-right'>Cost incl. VAT (AED)</TableHead>
									<TableHead>Recorded by</TableHead>
									<TableHead>Bill</TableHead>
									{role === "admin" && <TableHead />}
								</TableRow>
							</TableHeader>
							<TableBody>
								{po.deliveries.map((d) => (
									<TableRow key={d.key} className={d.voided ? "text-gray-400 bg-gray-50" : undefined}>
										<TableCell className='whitespace-nowrap text-sm align-top'>
											{d.date}
											{d.voided && <Badge className='ml-2 bg-red-100 text-red-700 hover:bg-red-100'>Voided</Badge>}
										</TableCell>
										<TableCell className='text-sm align-top'>
											{d.lines.map((l, idx) => (
												<span key={idx} className={cn("block", d.voided && "line-through")}>
													{l.itemName}: {formatQty(l.quantity, l.unit)}
													{l.originalQuantity !== null && !d.voided && <span className='text-amber-700'> (was {formatQty(l.originalQuantity, l.unit)})</span>}
													{l.cost !== null && <span className='text-gray-500'> · AED {aed(l.cost)}</span>}
												</span>
											))}
											{d.notes && <span className='block text-gray-500 mt-1'>Note: {d.notes}</span>}
											{d.editedBy && !d.voided && <span className='block text-xs text-amber-700 mt-1'>Corrected {d.editedBy}</span>}
											{d.voided && (
												<span className='block text-xs text-red-700 mt-1'>
													Voided {d.voidedBy}
													{d.voidReason ? `: ${d.voidReason}` : ""}
												</span>
											)}
										</TableCell>
										<TableCell className='text-right font-medium align-top'>
											{aed(d.totalCost)}
											{d.vat && (
												<span className='block text-xs font-normal text-gray-500' data-testid='delivery-vat'>
													net {aed(d.vat.net)} + VAT {d.vat.rate}% {aed(d.vat.vat)}
												</span>
											)}
										</TableCell>
										<TableCell className='text-sm align-top'>{d.recordedBy ?? "-"}</TableCell>
										<TableCell className='align-top'>
											{d.billUrl ? (
												<a href={d.billUrl} target='_blank' rel='noopener noreferrer' className='inline-flex items-center gap-1 text-sm text-primary hover:underline'>
													View <ExternalLink className='h-3.5 w-3.5' />
												</a>
											) : (
												<span className='text-xs text-gray-400'>{d.hasBill ? "Unavailable" : "None"}</span>
											)}
											{role === "admin" && !d.voided && (
												<div className='mt-1'>
													<ReplaceBillButton target={{ scope: "delivery", id: d.anchorId, label: `${po.number}, delivery of ${d.date}`, hasBill: d.hasBill, billUrl: d.billUrl }} />
												</div>
											)}
										</TableCell>
										{role === "admin" && (
											<TableCell className='align-top'>
												{!d.voided && (
													<DeliveryEditButtons
														poNumber={po.number}
														delivery={{
															anchorId: d.anchorId,
															day: d.day,
															notes: d.notes,
															hasBill: d.hasBill,
															billUrl: d.billUrl,
															vatRate: d.vat?.rate ?? null,
															lines: d.lines.map((l) => ({ id: l.id, itemName: l.itemName, unit: l.unit, quantity: l.quantity, cost: l.cost })),
														}}
													/>
												)}
											</TableCell>
										)}
									</TableRow>
								))}
							</TableBody>
						</Table>
					</div>
				</Card>
			)}

			{/* Goods sent back to the supplier */}
			{returns.length > 0 && (
				<Card className='p-0 overflow-hidden' data-testid='returns-card'>
					<div className='px-4 py-3 bg-gray-50 border-b font-semibold flex justify-between'>
						<span>Returned to supplier</span>
						<span>Credited (incl. VAT): AED {aed(liveReturns.reduce((s, r) => s + r.total, 0))}</span>
					</div>
					<div className='overflow-x-auto'>
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>Return</TableHead>
									<TableHead>Items</TableHead>
									<TableHead className='text-right'>Value incl. VAT (AED)</TableHead>
									<TableHead>Reason</TableHead>
									<TableHead>Credit note</TableHead>
									<TableHead>Recorded by</TableHead>
									{role === "admin" && <TableHead />}
								</TableRow>
							</TableHeader>
							<TableBody>
								{returns.map((r) => (
									<TableRow key={r.id} className={r.voided ? "text-gray-400 bg-gray-50" : undefined}>
										<TableCell className='whitespace-nowrap text-sm align-top'>
											<span className='font-medium' translate='no'>
												{r.number}
											</span>
											<span className='block'>{r.returnDate}</span>
											{r.voided && <Badge className='mt-1 bg-red-100 text-red-700 hover:bg-red-100'>Voided</Badge>}
										</TableCell>
										<TableCell className='text-sm align-top'>
											{r.items.map((i, idx) => (
												<span key={idx} className={cn("block", r.voided && "line-through")}>
													{i.itemName}: {formatQty(i.quantity, i.unit)}
												</span>
											))}
											{r.voided && (
												<span className='block text-xs text-red-700 mt-1'>
													Voided {r.voidedBy}
													{r.voidReason ? `: ${r.voidReason}` : ""}
												</span>
											)}
										</TableCell>
										<TableCell className='text-right font-medium align-top'>
											{aed(r.total)}
											{r.vatItems > 0 && (
												<span className='block text-xs font-normal text-gray-500'>
													net {aed(r.net)} + VAT {aed(r.vat)}
												</span>
											)}
										</TableCell>
										<TableCell className='text-sm align-top max-w-64'>{r.reason}</TableCell>
										<TableCell className='align-top'>
											{r.creditNoteUrl ? (
												<a href={r.creditNoteUrl} target='_blank' rel='noopener noreferrer' className='inline-flex items-center gap-1 text-sm text-primary hover:underline'>
													View <ExternalLink className='h-3.5 w-3.5' />
												</a>
											) : (
												<span className='text-xs text-gray-400'>{r.hasCreditNote ? "Unavailable" : "None"}</span>
											)}
										</TableCell>
										<TableCell className='text-sm align-top'>
											{r.recordedByName}
											<span className='block text-xs text-gray-500'>{r.recordedAt}</span>
										</TableCell>
										{role === "admin" && <TableCell className='align-top'>{!r.voided && <VoidPurchaseReturnButton id={r.id} number={purchaseReturnNumber(r.id)} />}</TableCell>}
									</TableRow>
								))}
							</TableBody>
						</Table>
					</div>
				</Card>
			)}
		</div>
	);
}
