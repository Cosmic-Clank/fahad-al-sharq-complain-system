"use client";

import * as React from "react";
import DataTable from "react-data-table-component";
import { Button } from "@/components/ui/button";
import Image from "next/image";
import { useNavRouter } from "@/lib/use-nav-router";
import { useOpeningRow } from "@/lib/use-opening-row";
import { FolderInput, Plus, Scale, X } from "lucide-react";
import { toast } from "@/lib/notify";
import { descendantIds, groupOptions, NO_GROUP, type ItemGroupRow } from "@/lib/item-groups";
import { GroupSelect } from "./GroupSelect";
import { moveItemsToGroup } from "./item-group-actions";
import { formatQty , type UnitRef } from "@/lib/inventory-units";
import { inventoryBasePath } from "@/lib/inventory-paths";
import AdjustStockDialog, { type AdjustableItem } from "./AdjustStockDialog";
import { ItemSearchBox } from "@/components/ItemSearchBox";
import { matchesItemSearch } from "@/lib/item-search";
import InventoryExportButtons from "./InventoryExportButtons";

type InventoryRowData = {
	id: string;
	itemName: string;
	itemCode: string;
	category: string;
	/** Item-group id (null = ungrouped) and its full path ("-" = none) */
	groupId: number | null;
	groupPath: string;
	description: string;
	quantity: number;
	unit: UnitRef;
	/** null = no minimum stock level set */
	minQuantity: number | null;
	/** At or below the minimum */
	low: boolean;
	unitPrice: string;
	supplier: string;
	location: string;
	division: string;
	imageUrl: string;
	createdAt: string;
	updatedAt: string;
};

const ALL = "all";
const UNGROUPED = "none";

/** Mirror the filters into the address bar (no navigation, no server round trip) so a refresh keeps them. */
function syncUrl(params: Record<string, string | undefined>) {
	const url = new URL(window.location.href);
	for (const [key, val] of Object.entries(params)) {
		if (val) url.searchParams.set(key, val);
		else url.searchParams.delete(key);
	}
	window.history.replaceState(window.history.state, "", url);
}

export default function CustomInventoryDataTable({ data, role = "inventory_manager", groups = [], initialGroup, initialQuery = "" }: { data: InventoryRowData[]; role?: string; groups?: ItemGroupRow[]; initialGroup?: string; /** ?q= from the URL */ initialQuery?: string }) {
	const router = useNavRouter();
	// Search text applied to name / code (across all items, not just the current page)
	const [query, setQuery] = React.useState(initialQuery);
	// Follow ?q= when the server sends a new one (a link click); our own URL updates never change this prop
	React.useEffect(() => setQuery(initialQuery), [initialQuery]);
	const options = React.useMemo(() => groupOptions(groups), [groups]);
	// Filter: "all", "none" (ungrouped) or a group id — a group includes everything in its subgroups
	const [groupFilter, setGroupFilter] = React.useState<string>(() => (initialGroup === UNGROUPED || (initialGroup && groups.some((g) => String(g.id) === initialGroup)) ? initialGroup : ALL));
	const [selected, setSelected] = React.useState<InventoryRowData[]>([]);
	const [clearToggle, setClearToggle] = React.useState(false);
	// Back to page 1 whenever the search or group changes
	const resetPage = clearToggle;
	const [moveTarget, setMoveTarget] = React.useState<string>("");
	const [moving, setMoving] = React.useState(false);
	// Item whose "Adjust stock" dialog is open
	const [adjusting, setAdjusting] = React.useState<AdjustableItem | null>(null);
	const [adjustOpen, setAdjustOpen] = React.useState(false);

	// Follow the link the user clicked (e.g. from the Item Groups page). Only when ?group= itself changes —
	// not when the server re-sends the groups after a bulk move, which would throw away the chosen filter.
	React.useEffect(() => {
		setGroupFilter(initialGroup === UNGROUPED || (initialGroup && groups.some((g) => String(g.id) === initialGroup)) ? initialGroup : ALL);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [initialGroup]);

	const groupData = React.useMemo(() => {
		if (groupFilter === ALL) return data;
		if (groupFilter === UNGROUPED) return data.filter((row) => row.groupId === null);
		const ids = descendantIds(groups, Number(groupFilter));
		return data.filter((row) => row.groupId !== null && ids.has(row.groupId));
	}, [data, groupFilter, groups]);

	const visibleData = React.useMemo(() => (query ? groupData.filter((row) => matchesItemSearch(query, row.itemName, row.itemCode)) : groupData), [groupData, query]);

	const changeFilter = (value: string) => {
		setGroupFilter(value);
		setSelected([]);
		setClearToggle((t) => !t);
		syncUrl({ group: value === ALL ? undefined : value });
	};

	const changeQuery = (value: string) => {
		if (value === query) return;
		setQuery(value);
		setSelected([]);
		setClearToggle((t) => !t);
		syncUrl({ q: value || undefined });
	};

	const moveSelected = async () => {
		if (!moveTarget || selected.length === 0) return;
		setMoving(true);
		try {
			const result = await moveItemsToGroup(
				selected.map((row) => Number(row.id)),
				moveTarget === NO_GROUP ? null : Number(moveTarget)
			);
			if (result.success) {
				toast.success(result.message);
				setSelected([]);
				setClearToggle((t) => !t);
				setMoveTarget("");
				router.refresh();
			} else {
				toast.error(result.message);
			}
		} finally {
			setMoving(false);
		}
	};

	const opening = useOpeningRow<InventoryRowData>();
	const handleRowClick = (row: InventoryRowData) => {
		opening.markOpening(row);
		router.push(`${inventoryBasePath(role)}/item/${row.id}`);
	};

	const handleRestockClick = (e: React.MouseEvent, itemId: string) => {
		e.stopPropagation(); // Prevent row click
		router.push(`${inventoryBasePath(role)}/restock/${itemId}`);
	};

	const handleAdjustClick = (e: React.MouseEvent, row: InventoryRowData) => {
		e.stopPropagation(); // Prevent row click
		setAdjusting({ id: Number(row.id), itemName: row.itemName, quantity: row.quantity, unit: row.unit });
		setAdjustOpen(true);
	};

	const columns = [
		{ name: "ID", selector: (row: InventoryRowData) => row.id, sortable: true, grow: 0, width: "60px" },
		{ name: "Item Name", selector: (row: InventoryRowData) => row.itemName, sortable: true },
		{
			name: "Image",
			cell: (row: InventoryRowData) => (
				row.imageUrl !== "-" ? (
					<Image src={row.imageUrl} alt={row.itemName} width={40} height={40} className='rounded object-cover' />
				) : (
					<span className='text-gray-400'>No image</span>
				)
			),
			width: "60px",
		},
		{ name: "Item Code", selector: (row: InventoryRowData) => row.itemCode, sortable: true },
		{ name: "Category", selector: (row: InventoryRowData) => row.category, sortable: true },
		{ name: "Group", selector: (row: InventoryRowData) => row.groupPath, sortable: true, wrap: true, width: "180px" },
		{
			name: "Description",
			wrap: true,
			selector: (row: InventoryRowData) => row.description,
			format: (row: InventoryRowData) => {
				const maxLength = 50;
				return row.description.length > maxLength ? `${row.description.substring(0, maxLength)}...` : row.description;
			},
			sortable: true,
		},
		{
			name: "Quantity",
			selector: (row: InventoryRowData) => row.quantity,
			// data-tag keeps the row clickable through this custom cell
			cell: (row: InventoryRowData) => (
				<div data-tag='allowRowEvents' className={row.low ? "font-semibold text-amber-700" : undefined} title={row.minQuantity !== null ? `Minimum: ${formatQty(row.minQuantity, row.unit)}` : undefined}>
					{formatQty(row.quantity, row.unit)}
					{row.low && (
						<span data-tag='allowRowEvents' className='ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800'>
							Low
						</span>
					)}
				</div>
			),
			sortable: true,
		},
		{ name: "Unit Price", selector: (row: InventoryRowData) => row.unitPrice, sortable: true },
		{ name: "Supplier", selector: (row: InventoryRowData) => row.supplier, sortable: true },
		{ name: "Location", selector: (row: InventoryRowData) => row.location, sortable: true },
		{ name: "Division", selector: (row: InventoryRowData) => row.division, sortable: true },
		{ name: "Created At", selector: (row: InventoryRowData) => row.createdAt, sortable: true },
		{ name: "Updated At", selector: (row: InventoryRowData) => row.updatedAt, sortable: true },
		{
			name: "Actions",
			cell: (row: InventoryRowData) => (
				<div className="flex items-center gap-2">
					<Button size="sm" variant="outline" onClick={(e) => handleRestockClick(e, row.id)} className="flex items-center gap-1">
						<Plus className="h-3 w-3" />
						Restock
					</Button>
					<Button size="sm" variant="outline" onClick={(e) => handleAdjustClick(e, row)} className="flex items-center gap-1">
						<Scale className="h-3 w-3" />
						Adjust
					</Button>
				</div>
			),
			width: "230px",
		},
	];

	const customStyles = {
		headCells: {
			style: {
				paddingLeft: "8px",
				paddingRight: "8px",
				backgroundColor: "#f3f4f6",
				color: "#1f2937",
				fontSize: "0.875rem",
				fontWeight: "600",
			},
		},
		cells: {
			style: {
				paddingLeft: "8px",
				paddingRight: "8px",
			},
		},
	};

	return (
		<div className='p-4'>
			<div className='mb-3 flex flex-wrap items-center gap-3 rounded-md border bg-white p-3'>
				<ItemSearchBox value={query} onSearch={changeQuery} className='w-full sm:w-96' />
				<div className='sm:ml-auto'>
					<InventoryExportButtons request={{ kind: "items", q: query || undefined, group: groupFilter === ALL ? undefined : groupFilter }} />
				</div>
				{query && (
					<span className='text-sm text-gray-600' data-testid='search-count' aria-live='polite'>
						<span translate='no'>{visibleData.length}</span> item(s) match “<span translate='no'>{query}</span>”
					</span>
				)}
				{query && (
					<Button variant='ghost' size='sm' className='gap-1' onClick={() => changeQuery("")}>
						<X className='h-3.5 w-3.5' />
						Clear search
					</Button>
				)}
			</div>

			<div className='mb-3 flex flex-wrap items-center gap-3 rounded-md border bg-white p-3'>
				<label htmlFor='group-filter' className='text-sm font-medium'>
					Group
				</label>
				<div className='w-72 max-w-full'>
					<GroupSelect
						id='group-filter'
						options={options}
						value={groupFilter}
						onChange={changeFilter}
						extra={[
							{ value: ALL, label: "All items" },
							{ value: UNGROUPED, label: "Not in any group" },
						]}
					/>
				</div>
				<span className='text-sm text-gray-500'>
					<span translate='no'>{visibleData.length}</span> item(s){groupFilter !== ALL && " — a group includes its subgroups"}
				</span>
				{groupFilter !== ALL && (
					<Button variant='ghost' size='sm' className='gap-1' onClick={() => changeFilter(ALL)}>
						<X className='h-3.5 w-3.5' />
						Clear filter
					</Button>
				)}
			</div>

			{selected.length > 0 && (
				<div className='mb-3 flex flex-wrap items-center gap-3 rounded-md border border-blue-200 bg-blue-50 p-3'>
					<span className='text-sm font-medium'>
						<span translate='no'>{selected.length}</span> selected
					</span>
					<div className='w-72 max-w-full'>
						<GroupSelect options={options} value={moveTarget} onChange={setMoveTarget} extra={[{ value: NO_GROUP, label: "No group (take out of its group)" }]} placeholder='Move to group…' disabled={moving} />
					</div>
					<Button size='sm' className='gap-1' disabled={!moveTarget || moving} onClick={moveSelected}>
						<FolderInput className='h-4 w-4' />
						Move selected
					</Button>
				</div>
			)}

			<DataTable
				columns={columns}
				data={visibleData}
				pagination
				highlightOnHover
				pointerOnHover
				customStyles={customStyles}
				onRowClicked={handleRowClick}
				conditionalRowStyles={opening.rowStyles}
				selectableRows
				onSelectedRowsChange={({ selectedRows }) => setSelected(selectedRows)}
				clearSelectedRows={clearToggle}
				paginationResetDefaultPage={resetPage}
				noDataComponent={
					query ? (
						<div className='flex flex-col items-center gap-3 p-6 text-gray-500' data-testid='no-items-match'>
							<p>
								No items match “<span translate='no'>{query}</span>”{groupFilter !== ALL && " in this group"}.
							</p>
							<Button variant='outline' size='sm' className='gap-1' onClick={() => changeQuery("")}>
								<X className='h-3.5 w-3.5' />
								Clear search
							</Button>
						</div>
					) : (
						<p className='p-6 text-gray-500'>No items in this group.</p>
					)
				}
			/>

			<AdjustStockDialog item={adjusting} open={adjustOpen} onOpenChange={setAdjustOpen} />
		</div>
	);
}
