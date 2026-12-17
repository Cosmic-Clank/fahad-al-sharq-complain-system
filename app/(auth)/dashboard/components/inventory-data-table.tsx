"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { PendingButton } from "@/components/ui/pending-button";
import { Card } from "@/components/ui/card";
import Image from "next/image";
import { useNavRouter } from "@/lib/use-nav-router";
import { FolderInput, Plus, Scale, X } from "lucide-react";
import { askConfirm, toast } from "@/lib/notify";
import { descendantIds, groupOptions, NO_GROUP, type ItemGroupRow } from "@/lib/item-groups";
import { GroupSelect } from "./GroupSelect";
import { moveItemsToGroup } from "./item-group-actions";
import { formatQty, type UnitRef } from "@/lib/inventory-units";
import { inventoryBasePath } from "@/lib/inventory-paths";
import AdjustStockDialog, { type AdjustableItem } from "./AdjustStockDialog";
import { ItemSearchBox } from "@/components/ItemSearchBox";
import { matchesItemSearch } from "@/lib/item-search";
import InventoryExportButtons from "./InventoryExportButtons";
import { DataGrid, useGridUrl, type GridColumn } from "@/components/ui/data-grid";
import { GRID_PAGE_KEY } from "@/lib/data-grid-params";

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
	/** For sorting (null = no price) */
	unitPriceValue: number | null;
	supplier: string;
	location: string;
	division: string;
	imageUrl: string;
	/** Dubai dates for display, ISO for sorting */
	createdAt: string;
	updatedAt: string;
	createdAtISO: string;
	updatedAtISO: string;
};

const ALL = "all";
const UNGROUPED = "none";

const rowId = (r: InventoryRowData) => r.id;

export default function CustomInventoryDataTable({ data, role = "inventory_manager", groups = [], initialGroup, initialQuery = "" }: { data: InventoryRowData[]; role?: string; groups?: ItemGroupRow[]; initialGroup?: string; /** ?q= from the URL */ initialQuery?: string }) {
	const router = useNavRouter();
	// Filters are mirrored into the address bar (no server round trip) so a refresh or the back button keeps them
	const { setParams } = useGridUrl();
	const syncUrl = (updates: Record<string, string | undefined>) => setParams({ ...updates, [GRID_PAGE_KEY]: null }, { navigate: false });
	// Search text applied to name / code (across all items, not just the current page)
	const [query, setQuery] = React.useState(initialQuery);
	// Follow ?q= when the server sends a new one (a link click); our own URL updates never change this prop
	React.useEffect(() => setQuery(initialQuery), [initialQuery]);
	const options = React.useMemo(() => groupOptions(groups), [groups]);
	// Filter: "all", "none" (ungrouped) or a group id; a group includes everything in its subgroups
	const [groupFilter, setGroupFilter] = React.useState<string>(() => (initialGroup === UNGROUPED || (initialGroup && groups.some((g) => String(g.id) === initialGroup)) ? initialGroup : ALL));
	const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
	const [moveTarget, setMoveTarget] = React.useState<string>("");
	const [moving, setMoving] = React.useState(false);
	// Item whose "Adjust stock" dialog is open
	const [adjusting, setAdjusting] = React.useState<AdjustableItem | null>(null);
	const [adjustOpen, setAdjustOpen] = React.useState(false);

	// Follow the link the user clicked (e.g. from the Item Groups page). Only when ?group= itself changes,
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

	// Selected rows that are still in the list (a filter change clears the selection anyway)
	const selected = React.useMemo(() => visibleData.filter((row) => selectedIds.includes(row.id)), [visibleData, selectedIds]);

	const changeFilter = (value: string) => {
		setGroupFilter(value);
		setSelectedIds([]);
		syncUrl({ group: value === ALL ? undefined : value });
	};

	const changeQuery = (value: string) => {
		if (value === query) return;
		setQuery(value);
		setSelectedIds([]);
		syncUrl({ q: value || undefined });
	};

	const moveSelected = async () => {
		if (!moveTarget || selected.length === 0) return;
		// Confirm first: "select all" can pick every item, and a move can't be undone (their old groups aren't kept)
		const targetPath = options.find((o) => String(o.id) === moveTarget)?.path;
		const question = moveTarget === NO_GROUP || !targetPath ? `Take ${selected.length} item(s) out of their group?` : `Move ${selected.length} item(s) to "${targetPath}"?`;
		if (!askConfirm(question)) return;
		setMoving(true);
		try {
			const result = await moveItemsToGroup(
				selected.map((row) => Number(row.id)),
				moveTarget === NO_GROUP ? null : Number(moveTarget)
			);
			if (result.success) {
				toast.success(result.message);
				setSelectedIds([]);
				setMoveTarget("");
				router.refresh();
			} else {
				toast.error(result.message);
			}
		} catch (error) {
			console.error("Action failed:", error);
			toast.error("Something went wrong. Please try again.");
		} finally {
			setMoving(false);
		}
	};

	const base = inventoryBasePath(role);
	const rowHref = React.useCallback((row: InventoryRowData) => `${base}/item/${row.id}`, [base]);

	const columns = React.useMemo<GridColumn<InventoryRowData>[]>(
		() => [
			{ id: "id", header: "ID", value: (row) => Number(row.id) },
			{ id: "itemName", header: "Item Name", value: (row) => row.itemName, className: "min-w-40 whitespace-normal" },
			{
				id: "image",
				header: "Image",
				cell: (row) => (row.imageUrl !== "-" ? <Image src={row.imageUrl} alt={row.itemName} width={40} height={40} className='rounded object-cover' /> : <span className='text-gray-400'>No image</span>),
			},
			{ id: "itemCode", header: "Item Code", value: (row) => row.itemCode },
			{ id: "category", header: "Category", value: (row) => row.category },
			{ id: "group", header: "Group", value: (row) => row.groupPath, className: "min-w-44 whitespace-normal" },
			{
				id: "description",
				header: "Description",
				value: (row) => row.description,
				cell: (row) => (row.description.length > 50 ? `${row.description.substring(0, 50)}...` : row.description),
				className: "min-w-48 whitespace-normal",
			},
			{
				id: "quantity",
				header: "Quantity",
				value: (row) => row.quantity,
				align: "right",
				cell: (row) => (
					<span className={row.low ? "font-semibold text-amber-700" : undefined} title={row.minQuantity !== null ? `Minimum: ${formatQty(row.minQuantity, row.unit)}` : undefined}>
						{formatQty(row.quantity, row.unit)}
						{row.low && <span className='ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800'>Low</span>}
					</span>
				),
			},
			{ id: "unitPrice", header: "Unit Price", value: (row) => row.unitPriceValue, cell: (row) => row.unitPrice, align: "right" },
			{ id: "supplier", header: "Supplier", value: (row) => row.supplier },
			{ id: "location", header: "Location", value: (row) => row.location },
			{ id: "division", header: "Division", value: (row) => row.division },
			{ id: "createdAt", header: "Created At", value: (row) => row.createdAtISO, cell: (row) => row.createdAt },
			{ id: "updatedAt", header: "Updated At", value: (row) => row.updatedAtISO, cell: (row) => row.updatedAt },
			{
				id: "actions",
				header: "Actions",
				align: "right",
				cell: (row) => (
					<div className='flex items-center justify-end gap-2'>
						<Button size='sm' variant='outline' onClick={() => router.push(`${base}/restock/${row.id}`)} className='flex items-center gap-1'>
							<Plus className='h-3 w-3' />
							Restock
						</Button>
						<Button
							size='sm'
							variant='outline'
							onClick={() => {
								setAdjusting({ id: Number(row.id), itemName: row.itemName, quantity: row.quantity, unit: row.unit });
								setAdjustOpen(true);
							}}
							className='flex items-center gap-1'>
							<Scale className='h-3 w-3' />
							Adjust
						</Button>
					</div>
				),
			},
		],
		[base, router]
	);

	return (
		<div className='space-y-4'>
			<Card className='gap-3 p-4'>
				<div className='flex flex-wrap items-center gap-3'>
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

				<div className='flex flex-wrap items-center gap-3'>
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
					<span translate='no'>{visibleData.length}</span> item(s){groupFilter !== ALL && " (a group includes its subgroups)"}
				</span>
				{groupFilter !== ALL && (
					<Button variant='ghost' size='sm' className='gap-1' onClick={() => changeFilter(ALL)}>
						<X className='h-3.5 w-3.5' />
						Clear filter
					</Button>
				)}
				</div>
			</Card>

			{selected.length > 0 && (
				<div className='mb-3 flex flex-wrap items-center gap-3 rounded-md border border-blue-200 bg-blue-50 p-3'>
					<span className='text-sm font-medium'>
						<span translate='no'>{selected.length}</span> selected
					</span>
					<div className='w-72 max-w-full'>
						<GroupSelect options={options} value={moveTarget} onChange={setMoveTarget} extra={[{ value: NO_GROUP, label: "No group (take out of its group)" }]} placeholder='Move to group…' disabled={moving} />
					</div>
					<PendingButton size='sm' className='gap-1' pending={moving} disabled={!moveTarget} onClick={moveSelected}>
						<FolderInput className='h-4 w-4' />
						Move selected
					</PendingButton>
					<Button size='sm' variant='ghost' className='gap-1' disabled={moving} onClick={() => setSelectedIds([])}>
						<X className='h-3.5 w-3.5' />
						Clear selection
					</Button>
				</div>
			)}

			<Card className='p-0 overflow-hidden'>
				<DataGrid
					columns={columns}
					data={visibleData}
					getRowId={rowId}
					rowHref={rowHref}
					urlSync
					selectable
					selectAllScope='all'
					selectedIds={selectedIds}
					onSelectedIdsChange={setSelectedIds}
					emptyMessage={
						query ? (
							<div className='flex flex-col items-center gap-3 text-gray-500' data-testid='no-items-match'>
								<p>
									No items match “<span translate='no'>{query}</span>”{groupFilter !== ALL && " in this group"}.
								</p>
								<Button variant='outline' size='sm' className='gap-1' onClick={() => changeQuery("")}>
									<X className='h-3.5 w-3.5' />
									Clear search
								</Button>
							</div>
						) : (
							<p className='text-gray-500'>No items in this group.</p>
						)
					}
				/>
			</Card>

			<AdjustStockDialog item={adjusting} open={adjustOpen} onOpenChange={setAdjustOpen} />
		</div>
	);
}
