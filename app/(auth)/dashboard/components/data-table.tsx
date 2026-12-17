"use client";

// The complaints list (admin + technician). The server pages, sorts and filters (lib/complaints-list-server.ts);
// every filter, the page, page size and sort live in the URL, so the back button returns to the same view.

import * as React from "react";
import { Lock, Globe, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DataGrid, useGridUrl, type GridColumn } from "@/components/ui/data-grid";
import { GRID_PAGE_KEY } from "@/lib/data-grid-params";
import { COMPLAINT_PAGE_SIZES, type ComplaintFilters, type ComplaintListRow, type ComplaintStatusCounts } from "@/lib/complaints-list";
import type { Building } from "./buildingActions";

const STATUS_BADGE: Record<string, string> = {
	Completed: "bg-green-100 text-green-800 hover:bg-green-100",
	"In Progress": "bg-amber-100 text-amber-800 hover:bg-amber-100",
	Incomplete: "bg-red-100 text-red-700 hover:bg-red-100",
};

const COLUMNS: GridColumn<ComplaintListRow>[] = [
	{ id: "id", header: "ID", value: (r) => r.id, sortable: true },
	{
		id: "type",
		header: "Type",
		sortable: true,
		cell: (r) =>
			r.isPrivate ? (
				<span className='inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-purple-100 text-purple-800 whitespace-nowrap'>
					<Lock className='w-3 h-3 shrink-0' /> Private
				</span>
			) : (
				<span className='inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-100 text-blue-800 whitespace-nowrap'>
					<Globe className='w-3 h-3 shrink-0' /> Public
				</span>
			),
	},
	{ id: "assignedTo", header: "Assigned To", value: (r) => r.assignedTo, sortable: true, cellClassName: (r) => (r.mine ? "bg-yellow-100 text-green-800" : undefined) },
	{ id: "customerName", header: "Customer Name", value: (r) => r.customerName, sortable: true },
	{ id: "customerEmail", header: "Customer Email", value: (r) => r.customerEmail, sortable: true },
	{ id: "customerPhone", header: "Customer Phone", value: (r) => r.customerPhone, sortable: true },
	{ id: "buildingName", header: "Building Name", value: (r) => r.buildingName, sortable: true },
	{ id: "apartmentNumber", header: "Apartment Number", value: (r) => r.apartmentNumber, sortable: true },
	{ id: "convenientTime", header: "Convenient Time", value: (r) => r.convenientTime, sortable: true },
	{ id: "description", header: "Description", value: (r) => r.description, sortable: true, className: "min-w-64 max-w-md whitespace-normal" },
	{ id: "createdAt", header: "Submitted On", value: (r) => r.createdAt, sortable: true },
	{
		id: "status",
		header: "Status",
		sortable: true,
		cell: (r) => <Badge className={STATUS_BADGE[r.status]}>{r.status}</Badge>,
	},
	{ id: "completedBy", header: "Completed By", value: (r) => r.completedBy, sortable: true },
	{ id: "workedOn", header: "Worked On", value: (r) => r.workedOn, sortable: true },
];

const rowId = (r: ComplaintListRow) => r.id;

type Props = {
	rows: ComplaintListRow[];
	counts: ComplaintStatusCounts;
	role: "admin" | "employee";
	/** From the server (listEmirates in lib/buildings-server.ts) */
	emirates: string[];
	/** Buildings of the chosen emirate (empty when none is chosen) */
	buildings: Building[];
	filters: ComplaintFilters;
	/** "Private Complaints" pages: a missing type means Private, so "All" is written as type=all */
	privateNav?: boolean;
};

export default function CustomDataTable({ rows, counts, role, emirates, buildings, filters, privateNav }: Props) {
	const { setParams, pending } = useGridUrl();
	// Any filter change goes back to page 1; the server renders the new page
	const setFilter = (updates: Record<string, string | null>) => setParams({ ...updates, [GRID_PAGE_KEY]: null }, { navigate: true });

	const selectedEmirate = filters.emirate ? (emirates.find((e) => e.toLowerCase() === filters.emirate!.toLowerCase()) ?? filters.emirate) : null;
	const selectedBuilding = filters.building;

	// Search box: typed text is local until submitted; follows the URL when it changes (back button, Clear)
	const [query, setQuery] = React.useState(filters.q ?? "");
	React.useEffect(() => setQuery(filters.q ?? ""), [filters.q]);

	const rowHref = React.useCallback((r: ComplaintListRow) => `/dashboard/${role}/complaint/${r.id}`, [role]);

	return (
		<div className='space-y-4'>
			{/* Filters bar: one card, emirate and building chips, then date / type / search */}
			<Card className='p-4'>
				<div className='space-y-4'>
					<div className='space-y-1'>
						<Label className='text-xs font-medium text-gray-600 block'>Emirate</Label>
						<div className='flex flex-wrap gap-2'>
							<Button size='sm' variant={!selectedEmirate ? "default" : "outline"} onClick={() => setFilter({ emirate: null, building: null })}>
								All Emirates
							</Button>
							{emirates.length === 0 ? (
								<Button size='sm' variant='outline' disabled>
									No emirates
								</Button>
							) : (
								emirates.map((e) => (
									<Button key={e} size='sm' variant={selectedEmirate === e ? "default" : "outline"} onClick={() => setFilter({ emirate: e, building: null })}>
										{e}
									</Button>
								))
							)}
						</div>
					</div>

					{selectedEmirate && (
						<div className='space-y-1'>
							<Label className='text-xs font-medium text-gray-600 block'>Buildings in {selectedEmirate}</Label>
							<div className='flex flex-wrap gap-2'>
								<Button size='sm' variant={selectedBuilding === null ? "default" : "outline"} onClick={() => setFilter({ building: null })}>
									All {selectedEmirate}
								</Button>
								{buildings.length === 0 ? (
									<Button size='sm' variant='outline' disabled>
										No buildings
									</Button>
								) : (
									buildings.map((b) => (
										<Button key={b.id} size='sm' variant={selectedBuilding === b.id ? "default" : "outline"} onClick={() => setFilter({ building: String(b.id) })}>
											{b.buildingName}
										</Button>
									))
								)}
							</div>

							<div className='pt-1 flex gap-2 flex-wrap'>
								<Badge variant='secondary'>{selectedEmirate}</Badge>
								{selectedBuilding !== null && <Badge variant='outline'>{buildings.find((b) => b.id === selectedBuilding)?.buildingName}</Badge>}
							</div>
						</div>
					)}

					{/* Date range, type and search */}
					<div className='flex flex-wrap items-end gap-3'>
						<div className='space-y-1'>
							<Label htmlFor='date-from' className='text-xs font-medium text-gray-600 block'>
								From
							</Label>
							<Input id='date-from' type='date' value={filters.from ?? ""} max={filters.to || undefined} onChange={(e) => setFilter({ from: e.target.value || null })} className='w-fit' />
						</div>
						<div className='space-y-1'>
							<Label htmlFor='date-to' className='text-xs font-medium text-gray-600 block'>
								To
							</Label>
							<Input id='date-to' type='date' value={filters.to ?? ""} min={filters.from || undefined} onChange={(e) => setFilter({ to: e.target.value || null })} className='w-fit' />
						</div>
						{(filters.from || filters.to) && (
							<Button size='sm' variant='outline' onClick={() => setFilter({ from: null, to: null })}>
								Clear
							</Button>
						)}
						<div className='space-y-1'>
							<Label htmlFor='complaint-type' className='text-xs font-medium text-gray-600 block'>
								Type
							</Label>
							<select id='complaint-type' className='h-9 rounded-md border border-input bg-white px-3 text-sm' value={filters.type ?? ""} onChange={(e) => setFilter({ type: e.target.value || (privateNav ? "all" : null) })}>
								<option value=''>All</option>
								<option value='public'>Public</option>
								<option value='private'>Private</option>
							</select>
						</div>
						<form
							className='flex flex-wrap items-end gap-2'
							onSubmit={(e) => {
								e.preventDefault();
								setFilter({ q: query.trim() || null });
							}}>
							<div className='space-y-1'>
								<Label htmlFor='complaint-search' className='text-xs font-medium text-gray-600 block'>
									Search
								</Label>
								<Input id='complaint-search' type='search' value={query} onChange={(e) => setQuery(e.target.value)} placeholder='ID, customer, phone, building, apt...' className='w-64 max-w-full' maxLength={100} />
							</div>
							<Button type='submit' size='sm' variant='outline' className='gap-1'>
								<Search className='h-4 w-4' />
								Search
							</Button>
							{filters.q && (
								<Button
									type='button'
									size='sm'
									variant='ghost'
									className='gap-1'
									onClick={() => {
										setQuery("");
										setFilter({ q: null });
									}}>
									<X className='h-4 w-4' />
									Clear search
								</Button>
							)}
						</form>
					</div>
				</div>
			</Card>

			{/* Status summary: one compact row of colour-coded chips (counts follow the current filters) */}
			<div className='flex flex-wrap items-center gap-2'>
				<StatChip label='Completed' value={counts.completed} className='bg-green-100 text-green-800' />
				<StatChip label='Pending' value={counts.inProgress} className='bg-yellow-100 text-yellow-800' />
				<StatChip label='Incomplete' value={counts.incomplete} className='bg-red-100 text-red-800' />
				<StatChip label='Total' value={counts.total} className='bg-secondary text-secondary-foreground' />
				<span className='text-xs text-gray-500'>Counts reflect current filters</span>
			</div>

			<Card className='p-0 overflow-hidden'>
				<DataGrid
					mode='server'
					columns={COLUMNS}
					data={rows}
					rowCount={counts.total}
					getRowId={rowId}
					rowHref={rowHref}
					pageSizeOptions={COMPLAINT_PAGE_SIZES}
					pending={pending}
					emptyMessage='No complaints match these filters.'
				/>
			</Card>
		</div>
	);
}

function StatChip({ label, value, className }: { label: string; value: number; className: string }) {
	return (
		<Badge className={className}>
			{label}:
			<span className='font-bold' translate='no'>
				{value}
			</span>
		</Badge>
	);
}
