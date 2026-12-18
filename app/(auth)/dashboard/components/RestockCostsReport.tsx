import React, { Suspense } from "react";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import PageHeader from "@/components/PageHeader";
import EmptyState from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LinkRow } from "@/components/ui/link-row";
import { ExternalLink, Layers, Receipt } from "lucide-react";
import DownloadPdfButton from "@/app/(auth)/dashboard/admin/hr/components/DownloadPdfButton";
import { exportRestockCostsXlsx, getRestockCostReport, getVoidedRestocks, type RestockCostFilters, type RestockCostRow } from "./restock-cost-actions";
import { cleanRestockFilters } from "@/lib/restock-filters";
import ListCapNotice from "./ListCapNotice";
import RestockEditButtons from "./RestockEditButtons";
import ReplaceBillButton from "./ReplaceBillButton";
import InventoryExportButtons from "./InventoryExportButtons";
import { formatQty } from "@/lib/inventory-units";
import { currentMonthDubai, daysInMonth, monthLabel } from "@/lib/hr-dates";
import { inventoryBasePath } from "@/lib/inventory-paths";
import { ReportBodySkeleton } from "@/components/skeletons/pages";

const aed = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function monthRange(month: string): { from: string; to: string } {
	const days = daysInMonth(month);
	return { from: days[0], to: days[days.length - 1] };
}

function previousMonth(month: string): string {
	const [y, m] = month.split("-").map(Number);
	return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/**
 * Shared server component: every restock with what it cost and a link to its bill,
 * with the total material cost. Rendered by the admin and inventory_manager routes.
 */
export default function RestockCostsReport({ filters: rawFilters, role }: { filters: RestockCostFilters; role: "admin" | "inventory_manager" }) {
	// A date that isn't a real day (a hand-typed ?from=2026-02-30) or an empty box is left out, with a note below
	const clean = cleanRestockFilters(rawFilters);
	const filters: RestockCostFilters = { from: clean.from, to: clean.to };
	const base = `${inventoryBasePath(role)}/restock-costs`;
	const thisMonth = monthRange(currentMonthDubai());
	const lastMonth = monthRange(previousMonth(currentMonthDubai()));

	// The strip and the filters need no data, so they show at once; the figures stream in below them
	return (
		<div className='p-4 space-y-4'>
			<PageHeader
				icon={Receipt}
				title='Restock Costs'
				description={
					<>
						Every restock with what it cost and its bill, and the total spent on materials. Goods sent back to a supplier (
						<Link href={`${inventoryBasePath(role)}/purchase-returns`} className='underline text-primary'>
							purchase returns
						</Link>
						) appear as negative rows, so the totals are net of returns.
					</>
				}
				action={
					<Button asChild className='gap-2'>
						<Link href={`${inventoryBasePath(role)}/restock/multiple`} data-testid='restock-several'>
							<Layers className='h-4 w-4' />
							Restock several items
						</Link>
					</Button>
				}
			/>

			{/* Filters (plain GET form) */}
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
						<Link className='underline text-primary' href={`${base}?from=${thisMonth.from}&to=${thisMonth.to}`}>
							This month
						</Link>
						<Link className='underline text-primary' href={`${base}?from=${lastMonth.from}&to=${lastMonth.to}`}>
							Last month
						</Link>
						<Link className='underline text-primary' href={base}>
							All time
						</Link>
					</div>
					<div className='ml-auto flex flex-wrap gap-2'>
						<InventoryExportButtons pdfOnly request={{ kind: "restock-costs", from: filters.from || undefined, to: filters.to || undefined }} />
						<DownloadPdfButton getPdf={exportRestockCostsXlsx.bind(null, filters)} label='Download Excel' />
					</div>
				</form>
			</Card>

			<Suspense fallback={<ReportBodySkeleton tiles={5} rows={6} cols={8} />}>
				<RestockCostsBody filters={filters} ignored={clean.ignored} role={role} />
			</Suspense>
		</div>
	);
}

/** Everything under the filters: the queries run here (in parallel) so the page frame does not wait for them. */
async function RestockCostsBody({ filters, ignored, role }: { filters: RestockCostFilters; ignored: string[]; role: "admin" | "inventory_manager" }) {
	const isAdmin = role === "admin";
	const [report, voided] = await Promise.all([getRestockCostReport(filters), isAdmin ? getVoidedRestocks(filters) : Promise.resolve([] as RestockCostRow[])]);
	const rangeLabel = filters.from || filters.to ? `${filters.from || "…"} to ${filters.to || "…"}` : "All time";

	return (
		<>
			{/* Summary */}
			<div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-5'>
				<Card className='p-4'>
					<p className='text-xs text-gray-500'>Total material cost incl. VAT{report.returns.count > 0 ? ", net of returns" : ""} · {rangeLabel}</p>
					<p className='text-2xl font-bold text-green-700' data-testid='total-cost'>AED {aed(report.totalCost)}</p>
					{report.returns.count > 0 && (
						<p className='text-xs text-gray-500' data-testid='returns-note'>
							Purchases AED {aed(report.totalCost + report.returns.total)} − returns AED {aed(report.returns.total)}
						</p>
					)}
				</Card>
				<Card className='p-4'>
					<p className='text-xs text-gray-500'>Net (before VAT)</p>
					<p className='text-2xl font-bold' data-testid='total-net'>{report.vat.rows > 0 ? `AED ${aed(report.vat.net)}` : "-"}</p>
				</Card>
				<Card className='p-4'>
					<p className='text-xs text-gray-500'>VAT</p>
					<p className='text-2xl font-bold' data-testid='total-vat'>{report.vat.rows > 0 ? `AED ${aed(report.vat.vat)}` : "-"}</p>
				</Card>
				<Card className='p-4'>
					<p className='text-xs text-gray-500'>Restocks</p>
					<p className='text-2xl font-bold'>{report.restockCount}</p>
					{report.returns.count > 0 && <p className='text-xs text-gray-500'>+ {report.returns.count} return{report.returns.count === 1 ? "" : "s"} to suppliers</p>}
				</Card>
				<Card className='p-4'>
					<p className='text-xs text-gray-500'>Without a recorded cost</p>
					<p className='text-2xl font-bold'>{report.withoutCost}</p>
					{report.withoutCost > 0 && <p className='text-xs text-gray-500'>Made before cost and bill were required.</p>}
				</Card>
			</div>

			{ignored.length > 0 && (
				<p className='rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900' data-testid='bad-date-note'>
					{ignored.join(" and ")} {ignored.length === 1 ? "is not a real date" : "are not real dates"}, so {ignored.length === 1 ? "it was" : "they were"} ignored. Pick the dates again above.
				</p>
			)}

			<ListCapNotice noun='restocks and returns' shown={report.rowsShown} total={report.rowsTotal} hint='The totals above cover all of them. Narrow the dates to list the others, or use Download Excel (up to 20,000 rows).' />

			{report.withoutVat.count > 0 && (
				<p className='rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900' data-testid='no-vat-note'>
					{report.withoutVat.count} older restock{report.withoutVat.count === 1 ? "" : "s"} (AED {aed(report.withoutVat.total)}) {report.withoutVat.count === 1 ? "was" : "were"} recorded before VAT was added, so only their VAT-inclusive total is known. They are in the
					total but not in Net or VAT (shown as &ldquo;-&rdquo;). Net + VAT = AED {aed(report.vat.total)} for the {report.vat.rows} row{report.vat.rows === 1 ? "" : "s"} that have a VAT breakdown.
				</p>
			)}

			{report.returnsWithoutVat.count > 0 && (
				<p className='rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900' data-testid='no-vat-returns-note'>
					{report.returnsWithoutVat.count} return{report.returnsWithoutVat.count === 1 ? "" : "s"} to suppliers (AED {aed(report.returnsWithoutVat.total)}) {report.returnsWithoutVat.count === 1 ? "is" : "are"} of older deliveries that have no VAT breakdown either. {report.returnsWithoutVat.count === 1 ? "It is" : "They are"} deducted from the total only.
				</p>
			)}

			{report.rows.length === 0 ? (
				<EmptyState>No restocks in this period.</EmptyState>
			) : (
				<>
					{/* Monthly totals */}
					{report.months.length > 1 && (
						<Card className='p-0 overflow-hidden'>
							<div className='px-4 py-3 bg-gray-50 border-b font-semibold'>By month</div>
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>Month</TableHead>
										<TableHead className='text-right'>Restocks / returns</TableHead>
										<TableHead className='text-right'>Net (AED)</TableHead>
										<TableHead className='text-right'>VAT (AED)</TableHead>
										<TableHead className='text-right'>Total (AED)</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									{report.months.map((m) => (
										<TableRow key={m.month}>
											<TableCell>{monthLabel(m.month)}</TableCell>
											<TableCell className='text-right'>
													{m.restocks}
													{m.returns > 0 && <span className='text-orange-700'> / {m.returns}</span>}
												</TableCell>
											<TableCell className='text-right'>{m.vatRows > 0 ? aed(m.net) : <span className='text-gray-400'>-</span>}</TableCell>
											<TableCell className='text-right'>{m.vatRows > 0 ? aed(m.vat) : <span className='text-gray-400'>-</span>}</TableCell>
											<TableCell className='text-right font-medium'>
												{aed(m.cost)}
												{m.withoutVatCost !== 0 && <span className='block text-xs font-normal text-gray-500'>incl. {aed(m.withoutVatCost)} with no VAT breakdown</span>}
											</TableCell>
										</TableRow>
									))}
								</TableBody>
							</Table>
						</Card>
					)}

					{/* Every restock */}
					<Card className='p-0 overflow-hidden'>
						<div className='px-4 py-3 bg-gray-50 border-b font-semibold'>All restocks{report.returns.count > 0 ? " and returns to suppliers" : ""}</div>
						<div className='overflow-x-auto'>
							<Table>
								<TableHeader>
									<TableRow>
										<TableHead>Date</TableHead>
										<TableHead>Item</TableHead>
										<TableHead className='text-right'>Quantity</TableHead>
										<TableHead className='text-right'>Net (AED)</TableHead>
										<TableHead className='text-right'>VAT (AED)</TableHead>
										<TableHead className='text-right'>Total (AED)</TableHead>
										<TableHead className='text-right'>Per unit (incl. VAT)</TableHead>
										<TableHead>Supplier</TableHead>
										<TableHead>Recorded By</TableHead>
										<TableHead>Bill</TableHead>
										<TableHead>Notes</TableHead>
										{isAdmin && <TableHead />}
									</TableRow>
								</TableHeader>
								<TableBody>
									{report.rows.map((r) => (
										<LinkRow href={`${inventoryBasePath(role)}/item/${r.inventoryId}`} key={`${r.kind}-${r.id}`} className={r.kind === "RETURN" ? "bg-orange-50/60 text-orange-900" : undefined} data-testid={r.kind === "RETURN" ? "return-row" : "restock-row"}>
											<TableCell className='whitespace-nowrap text-sm'>{r.date}</TableCell>
											<TableCell>
												{r.kind === "RETURN" && (
													<span className='mb-0.5 inline-block rounded bg-orange-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-orange-800' translate='no'>
														Return {r.returnNumber ?? ""}
													</span>
												)}
												{r.kind === "RETURN" && <br />}
												<Link href={`${inventoryBasePath(role)}/item/${r.inventoryId}`} className='font-medium hover:underline'>
													{r.itemName}
												</Link>
												{r.itemCode && <span className='block text-xs text-gray-500'>{r.itemCode}</span>}
											</TableCell>
											<TableCell className='text-right whitespace-nowrap'>
												{formatQty(r.quantity, r.unit)}
												{r.originalQuantity !== null && <span className='block text-xs text-gray-500'>was {formatQty(r.originalQuantity, r.unit)}</span>}
											</TableCell>
											<TableCell className='text-right text-sm' data-testid='row-net'>{r.net !== null ? aed(r.net) : <span className='text-gray-400' title='Recorded before VAT was added: only the total is known'>-</span>}</TableCell>
											<TableCell className='text-right text-sm' data-testid='row-vat'>
												{r.vatAmount !== null ? (
													<>
														{aed(r.vatAmount)}
														<span className='block text-xs text-gray-500'>{r.vatRate}%</span>
													</>
												) : (
													<span className='text-gray-400' title='Recorded before VAT was added: only the total is known'>-</span>
												)}
											</TableCell>
											<TableCell className='text-right font-medium' data-testid='row-total'>{r.cost !== null ? aed(r.cost) : <span className='text-gray-400'>-</span>}</TableCell>
											<TableCell className='text-right text-sm text-gray-600'>{r.unitPrice !== null ? aed(r.unitPrice) : <span className='text-gray-400'>-</span>}</TableCell>
											<TableCell className='text-sm'>
												{r.supplierName ?? <span className='text-gray-400'>-</span>}
												{r.poNumber && (
													<Link href={`${inventoryBasePath(role)}/purchase-orders/${r.purchaseOrderId}`} className='block text-xs text-primary hover:underline' translate='no'>
														{r.poNumber}
													</Link>
												)}
											</TableCell>
											<TableCell className='text-sm'>
												{r.recordedBy ?? <span className='text-gray-400'>-</span>}
												{r.editedBy && <span className='block text-xs text-amber-700'>Corrected {r.editedBy}</span>}
											</TableCell>
											<TableCell>
												{r.billUrl ? (
													<a href={r.billUrl} target='_blank' rel='noopener noreferrer' className='inline-flex items-center gap-1 text-sm text-primary hover:underline'>
														View <ExternalLink className='h-3.5 w-3.5' />
													</a>
												) : (
													<span className='text-xs text-gray-400'>{r.hasBill ? "Unavailable" : "None"}</span>
												)}
												{r.sharedBillCount > 1 && (
													<span className='mt-0.5 block whitespace-nowrap text-xs text-gray-500' title='These items were restocked together on one invoice and share this bill' data-testid='shared-bill'>
														Shared invoice · {r.sharedBillCount} items
													</span>
												)}
												{/* A plain restock's bill is replaced right here; a delivery's on its purchase order (one bill for all its lines) */}
												{isAdmin && r.kind === "RESTOCK" && r.purchaseOrderId === null && (
													<div className='mt-1'>
														<ReplaceBillButton target={{ scope: "restock", id: r.id, label: r.itemName, hasBill: r.hasBill, billUrl: r.billUrl, sharedCount: r.sharedBillCount }} />
													</div>
												)}
											</TableCell>
											<TableCell className='text-sm text-gray-600 max-w-64'>{r.notes ?? ""}</TableCell>
											{isAdmin && r.kind === "RETURN" && (
												<TableCell className='align-top'>
													<Link href={`${inventoryBasePath(role)}/purchase-returns`} className='text-xs text-primary underline whitespace-nowrap'>
														Purchase returns
													</Link>
												</TableCell>
											)}
											{isAdmin && r.kind === "RESTOCK" && (
												<TableCell className='align-top'>
													<RestockEditButtons
														restock={{
															id: r.id,
															itemName: r.itemName,
															unit: r.unit,
															quantity: r.quantity,
															cost: r.cost,
															vatRate: r.vatRate,
															vatAmount: r.vatAmount,
															day: r.day,
															supplierName: r.supplierName,
															userNote: r.userNote,
															hasBill: r.hasBill,
															billUrl: r.billUrl,
															sharedBillCount: r.sharedBillCount,
															purchaseOrderId: r.purchaseOrderId,
															poNumber: r.poNumber,
														}}
													/>
												</TableCell>
											)}
										</LinkRow>
									))}
								</TableBody>
							</Table>
						</div>
					</Card>

					<Card className='p-4 flex flex-row items-center justify-between'>
						<span className='font-semibold'>Total material cost · {rangeLabel}</span>
						<span className='text-sm text-gray-600' data-testid='footer-vat'>
							{report.vat.rows > 0 ? `Net AED ${aed(report.vat.net)} + VAT AED ${aed(report.vat.vat)} = AED ${aed(report.vat.total)}${report.withoutVat.count > 0 ? ` · + AED ${aed(report.withoutVat.total)} with no VAT breakdown` : ""}` : ""}
						</span>
						<span className='font-bold text-lg text-green-700'>AED {aed(report.totalCost)} <span className='text-xs font-normal'>incl. VAT</span></span>
					</Card>
				</>
			)}

			{voided.length > 0 && (
				<Card className='p-0 overflow-hidden'>
					<div className='px-4 py-3 bg-gray-50 border-b font-semibold'>Voided restocks · {voided.length}</div>
					<p className='px-4 pt-3 text-xs text-gray-500'>Kept for the record. They are not counted in any total above, and their stock was taken back.</p>
					<div className='overflow-x-auto'>
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>Date</TableHead>
									<TableHead>Item</TableHead>
									<TableHead className='text-right'>Quantity</TableHead>
									<TableHead className='text-right'>Total (AED)</TableHead>
									<TableHead>Voided</TableHead>
									<TableHead>Reason</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{voided.map((r) => (
									<TableRow key={r.id} className='text-gray-500'>
										<TableCell className='whitespace-nowrap text-sm'>{r.date}</TableCell>
										<TableCell className='line-through'>{r.itemName}</TableCell>
										<TableCell className='text-right whitespace-nowrap line-through'>{formatQty(r.quantity, r.unit)}</TableCell>
										<TableCell className='text-right line-through'>{r.cost !== null ? aed(r.cost) : "-"}</TableCell>
										<TableCell className='text-sm'>{r.voidedBy}</TableCell>
										<TableCell className='text-sm'>{r.voidReason}</TableCell>
									</TableRow>
								))}
							</TableBody>
						</Table>
					</div>
				</Card>
			)}
		</>
	);
}
