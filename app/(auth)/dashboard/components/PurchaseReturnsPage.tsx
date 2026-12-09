import React from "react";
import Link from "next/link";
import { ExternalLink, PackageX } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LinkRow } from "@/components/ui/link-row";
import { cn } from "@/lib/utils";
import { formatQty } from "@/lib/inventory-units";
import { currentMonthDubai, daysInMonth, todayYmdDubai } from "@/lib/hr-dates";
import { inventoryBasePath } from "@/lib/inventory-paths";
import { getPurchaseReturns, getPurchaseReturnsSummary, type PurchaseReturnFilters } from "./purchase-return-actions";
import ListCapNotice from "./ListCapNotice";
import { VoidPurchaseReturnButton } from "./PurchaseReturnButtons";
import InventoryExportButtons from "./InventoryExportButtons";

const aed = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function monthRange(month: string): { from: string; to: string } {
	const days = daysInMonth(month);
	return { from: days[0], to: days[days.length - 1] };
}

function previousMonth(month: string): string {
	const [y, m] = month.split("-").map(Number);
	return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/** Shared server component: every purchase return (goods sent back to a supplier) in a date range. Admin and inventory manager. */
export default async function PurchaseReturnsPage({ filters, role }: { filters: PurchaseReturnFilters; role: "admin" | "inventory_manager" }) {
	const isAdmin = role === "admin";
	const base = inventoryBasePath(role);
	// The list is the newest rows only (capped); the counts and totals are database aggregates over the whole range
	const [returns, summary] = await Promise.all([getPurchaseReturns(filters), getPurchaseReturnsSummary(filters)]);
	const today = todayYmdDubai();
	const thisMonth = monthRange(currentMonthDubai());
	const lastMonth = monthRange(previousMonth(currentMonthDubai()));
	const rangeLabel = filters.from || filters.to ? `${filters.from || "…"} to ${filters.to || "…"}` : "All time";

	const { total, net, vat } = summary;
	const hasVat = summary.vatItems > 0;

	return (
		<div className='p-4 space-y-4'>
			<div className='p-6 bg-white rounded-sm border-t-4 border-primary'>
				<div className='flex items-center gap-2'>
					<PackageX className='h-6 w-6 text-primary' />
					<h1 className='text-3xl font-bold'>Purchase Returns</h1>
				</div>
				<p className='text-gray-600 mt-1'>
					Goods sent back to a supplier. To record one, open the purchase order and click &ldquo;Return to supplier&rdquo;. They are deducted in{" "}
					<Link href={`${base}/restock-costs`} className='underline text-primary'>
						Restock Costs
					</Link>
					.
				</p>
			</div>

			<Card className='p-4'>
				<form method='get' className='flex flex-wrap items-end gap-3'>
					<div className='space-y-1'>
						<label htmlFor='from' className='text-xs font-medium text-gray-600 block'>
							From
						</label>
						<input id='from' name='from' type='date' defaultValue={filters.from ?? ""} className='h-9 rounded-md border border-input bg-white px-3 text-sm' />
					</div>
					<div className='space-y-1'>
						<label htmlFor='to' className='text-xs font-medium text-gray-600 block'>
							To
						</label>
						<input id='to' name='to' type='date' defaultValue={filters.to ?? ""} className='h-9 rounded-md border border-input bg-white px-3 text-sm' />
					</div>
					<Button type='submit' size='sm'>
						Apply
					</Button>
					<div className='flex gap-2 text-sm'>
						<Link className='underline text-primary' href={`${base}/purchase-returns?from=${today}&to=${today}`}>
							Today
						</Link>
						<Link className='underline text-primary' href={`${base}/purchase-returns?from=${thisMonth.from}&to=${thisMonth.to}`}>
							This month
						</Link>
						<Link className='underline text-primary' href={`${base}/purchase-returns?from=${lastMonth.from}&to=${lastMonth.to}`}>
							Last month
						</Link>
						<Link className='underline text-primary' href={`${base}/purchase-returns`}>
							All time
						</Link>
					</div>
					<div className='ml-auto'>
						<InventoryExportButtons request={{ kind: "purchase-returns", from: filters.from || undefined, to: filters.to || undefined }} />
					</div>
				</form>
			</Card>

			<div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-4'>
				<Card className='p-4'>
					<p className='text-xs text-gray-500'>Returns · {rangeLabel}</p>
					<p className='text-2xl font-bold' data-testid='returns-count'>
						{summary.liveCount}
					</p>
					{summary.voidedCount > 0 && <p className='text-xs text-gray-500'>+ {summary.voidedCount} voided</p>}
				</Card>
				<Card className='p-4'>
					<p className='text-xs text-gray-500'>Credited incl. VAT</p>
					<p className='text-2xl font-bold text-orange-700' data-testid='returns-total'>
						AED {aed(total)}
					</p>
				</Card>
				<Card className='p-4'>
					<p className='text-xs text-gray-500'>Net (before VAT)</p>
					<p className='text-2xl font-bold'>{hasVat ? `AED ${aed(net)}` : "—"}</p>
				</Card>
				<Card className='p-4'>
					<p className='text-xs text-gray-500'>VAT</p>
					<p className='text-2xl font-bold'>{hasVat ? `AED ${aed(vat)}` : "—"}</p>
				</Card>
			</div>

			<ListCapNotice noun='purchase returns' shown={returns.length} total={summary.rowsTotal} />

			{returns.length === 0 ? (
				<Card className='p-8 text-center text-gray-500 text-sm'>No purchase returns in this period.</Card>
			) : (
				<Card className='p-0 overflow-hidden'>
					<div className='overflow-x-auto'>
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>Return</TableHead>
									<TableHead>Order / supplier</TableHead>
									<TableHead>Items</TableHead>
									<TableHead className='text-right'>Value incl. VAT (AED)</TableHead>
									<TableHead>Reason</TableHead>
									<TableHead>Credit note</TableHead>
									<TableHead>Recorded by</TableHead>
									{isAdmin && <TableHead />}
								</TableRow>
							</TableHeader>
							<TableBody>
								{returns.map((r) => (
									<LinkRow href={`${base}/purchase-orders/${r.purchaseOrderId}`} key={r.id} className={cn(r.voided && "text-gray-400 bg-gray-50")} data-testid='return-row'>
										<TableCell className='whitespace-nowrap text-sm align-top'>
											<span className='font-medium' translate='no'>
												{r.number}
											</span>
											<span className='block'>{r.returnDate}</span>
											{r.voided && <Badge className='mt-1 bg-red-100 text-red-700 hover:bg-red-100'>Voided</Badge>}
										</TableCell>
										<TableCell className='text-sm align-top'>
											<Link href={`${base}/purchase-orders/${r.purchaseOrderId}`} className='text-primary hover:underline' translate='no'>
												{r.poNumber}
											</Link>
											<span className='block'>{r.supplierName}</span>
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
													{r.voidReason ? ` — ${r.voidReason}` : ""}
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
										{isAdmin && <TableCell className='align-top'>{!r.voided && <VoidPurchaseReturnButton id={r.id} number={r.number} />}</TableCell>}
									</LinkRow>
								))}
							</TableBody>
						</Table>
					</div>
				</Card>
			)}
		</div>
	);
}
