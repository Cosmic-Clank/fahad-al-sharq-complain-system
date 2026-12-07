import React from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Building2 } from "lucide-react";
import { getUsageByBuilding, getUsageBuildingOptions, exportUsageByBuildingXlsx, exportUsageByBuildingPdf, type UsageReportFilters } from "./inventory-report-actions";
import DownloadPdfButton from "@/app/(auth)/dashboard/admin/hr/components/DownloadPdfButton";
import { formatQty } from "@/lib/inventory-units";
import { round2 } from "@/lib/hr-payroll";

/**
 * Shared server component: which inventory was used on which building,
 * aggregated from complaint inventory usage logs. Rendered by both the
 * admin and inventory_manager routes.
 */
export default async function UsageByBuildingReport({ filters }: { filters: UsageReportFilters }) {
	const [rows, buildingOptions] = await Promise.all([getUsageByBuilding(filters), getUsageBuildingOptions()]);
	// An old link may carry a plain building name instead of a key: select its option
	const selectedBuilding = buildingOptions.some((o) => o.value === filters.building) ? filters.building : (buildingOptions.find((o) => o.label === filters.building)?.value ?? "");

	// Group rows per building (by key: two buildings may share a name) for display
	const byBuilding = new Map<string, typeof rows>();
	for (const row of rows) {
		const key = row.buildingKey ?? row.buildingName;
		if (!byBuilding.has(key)) byBuilding.set(key, []);
		byBuilding.get(key)!.push(row);
	}

	const grandCost = round2(rows.reduce((s, r) => s + (r.estimatedCost ?? 0), 0));

	return (
		<div className='p-4 space-y-4'>
			<div className='p-6 bg-white rounded-sm border-t-4 border-primary'>
				<div className='flex items-center gap-2'>
					<Building2 className='h-6 w-6 text-primary' />
					<h1 className='text-3xl font-bold'>Usage by Building</h1>
				</div>
				<p className='text-gray-600 mt-1'>Materials issued to each building, from approved store requests and from items logged on complaint jobs. Technician stock that isn&apos;t tied to a building is grouped under &quot;Stock&quot;.</p>
			</div>

			{/* Filters (plain GET form — no client JS needed) */}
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
					<div className='space-y-1'>
						<label htmlFor='building' className='text-xs font-medium text-gray-600 block'>
							Building
						</label>
						<select id='building' name='building' defaultValue={selectedBuilding} className='h-9 rounded-md border border-input bg-white px-3 text-sm min-w-48'>
							<option value=''>All buildings</option>
							{buildingOptions.map((o) => (
								<option key={o.value} value={o.value}>
									{o.label}
								</option>
							))}
						</select>
					</div>
					<Button type='submit' size='sm'>
						Apply
					</Button>
					<div className='ml-auto flex gap-2'>
						<DownloadPdfButton getPdf={exportUsageByBuildingPdf.bind(null, filters)} label='Detailed PDF' />
						<DownloadPdfButton getPdf={exportUsageByBuildingXlsx.bind(null, filters)} label='Export Excel' />
					</div>
				</form>
			</Card>

			{rows.length === 0 ? (
				<Card className='p-8 text-center text-gray-500 text-sm'>No inventory usage recorded for the selected filters.</Card>
			) : (
				<>
					{[...byBuilding.entries()].map(([key, items]) => {
						const building = items[0].buildingName;
						const buildingCost = round2(items.reduce((s, r) => s + (r.estimatedCost ?? 0), 0));
						return (
							<Card key={key} className='p-0 overflow-hidden'>
								<div className='px-4 py-3 bg-gray-50 border-b flex items-center justify-between flex-wrap gap-2'>
									<h2 className='font-semibold flex items-center gap-2'>
										<Building2 className='w-4 h-4 text-primary' />
										{building}
									</h2>
									<span className='text-sm text-gray-500'>
										{items.length} item{items.length === 1 ? "" : "s"} · est. cost AED {buildingCost.toFixed(2)}
									</span>
								</div>
								<Table>
									<TableHeader>
										<TableRow>
											<TableHead>Item</TableHead>
											<TableHead>Code</TableHead>
											<TableHead>Category</TableHead>
											<TableHead className='text-right'>Quantity Used</TableHead>
											<TableHead className='text-right'>Times Used</TableHead>
											<TableHead className='text-right'>Est. Cost (AED)</TableHead>
										</TableRow>
									</TableHeader>
									<TableBody>
										{items.map((row, i) => (
											<TableRow key={i}>
												<TableCell className='font-medium'>{row.itemName}</TableCell>
												<TableCell className='text-sm text-gray-500'>{row.itemCode ?? "—"}</TableCell>
												<TableCell className='text-sm text-gray-500'>{row.category ?? "—"}</TableCell>
												<TableCell className='text-right font-medium'>{formatQty(row.totalQuantity, row.unit)}</TableCell>
												<TableCell className='text-right'>{row.timesUsed}</TableCell>
												<TableCell className='text-right'>{row.estimatedCost !== null ? row.estimatedCost.toFixed(2) : "—"}</TableCell>
											</TableRow>
										))}
									</TableBody>
								</Table>
							</Card>
						);
					})}
					<Card className='p-4 flex items-center justify-between'>
						<span className='font-semibold'>Total estimated cost (all shown buildings)</span>
						<span className='font-bold text-lg text-green-700'>AED {grandCost.toFixed(2)}</span>
					</Card>
				</>
			)}
		</div>
	);
}
