"use client";

// The shared list grid: shadcn Table markup + TanStack Table (sorting, paging, row selection).
// Use it for long lists the user sorts / pages / selects; bounded tables stay a plain shadcn Table.
// See docs/ARCHITECTURE.md, "UI standard" → "Tables" for usage.
//
// Two modes:
// - client (default): `data` is the whole (already filtered) list; the grid sorts and pages it in the browser.
//   With `urlSync`, page / size / sort live in the URL (history.replaceState, no server round trip).
// - server: `data` is ONE page the server already sorted and sliced from the same URL params
//   (parseGridParams in lib/data-grid-params.ts), `rowCount` the total. Page / size / sort changes
//   navigate (router.replace) so the server renders the next page.

import * as React from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import {
	createPaginatedRowModel,
	createSortedRowModel,
	rowPaginationFeature,
	rowSelectionFeature,
	rowSortingFeature,
	tableFeatures,
	useTable,
	type ColumnDef,
	type PaginationState,
	type RowData,
	type RowSelectionState,
	type SortingState,
	type Updater,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LinkRow } from "@/components/ui/link-row";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useNavRouter } from "@/lib/use-nav-router";
import {
	clampPage,
	DEFAULT_PAGE_SIZE_OPTIONS,
	GRID_PAGE_KEY,
	GRID_SIZE_KEY,
	GRID_SORT_KEY,
	parseGridParams,
	sortToParam,
	type GridSort,
	type GridState,
} from "@/lib/data-grid-params";

export type { GridSort } from "@/lib/data-grid-params";

type CellValue = string | number | boolean | Date | null | undefined;

export type GridColumn<T extends RowData> = {
	/** Stable id; also the sort key in the URL (and what a server list sorts on). */
	id: string;
	header: React.ReactNode;
	/** The value the column sorts on (client mode) and shows when there is no `cell`. null / undefined sort last. */
	value?: (row: T) => CellValue;
	/** What the cell shows; defaults to `value` ("-" when empty). */
	cell?: (row: T) => React.ReactNode;
	/** Click-to-sort header. Default: true when `value` is given (client mode); server lists list their sortable ids explicitly. */
	sortable?: boolean;
	align?: "left" | "right" | "center";
	/** Applied to the header and every cell of the column (widths, wrapping). */
	className?: string;
	/** Extra classes for one cell (e.g. a highlight). */
	cellClassName?: (row: T) => string | undefined;
};

type BaseProps<T extends RowData> = {
	columns: GridColumn<T>[];
	data: T[];
	getRowId: (row: T) => string;
	/** Whole-row link (LinkRow): the first column's content becomes a real <a>; Ctrl/Cmd/middle click opens a new tab. */
	rowHref?: (row: T) => string | null;
	/** Column whose content is the row's <a> (default: the first column). */
	linkColumn?: string;
	/** Row checkboxes. Controlled: keep the ids in the parent (clear them after a bulk action or a filter change). */
	selectable?: boolean;
	selectedIds?: string[];
	onSelectedIdsChange?: (ids: string[]) => void;
	/** What the header checkbox selects: the rows on this page (default) or every row in `data` (client mode). */
	selectAllScope?: "page" | "all";
	pageSizeOptions?: readonly number[];
	defaultPageSize?: number;
	/** Order before the user clicks a header (client mode; a server list orders itself). */
	defaultSort?: GridSort;
	/** Shown in one row under the header when there are no rows (keep the filters above visible). */
	emptyMessage?: React.ReactNode;
	rowClassName?: (row: T) => string | undefined;
	/** Dim the rows (e.g. while a filter change is loading the next server page). */
	pending?: boolean;
	className?: string;
};

export type DataGridProps<T extends RowData> = BaseProps<T> &
	(
		| { mode?: "client"; /** Keep page / size / sort in the URL. */ urlSync?: boolean }
		| { mode: "server"; /** Total rows matching the filters (all pages). */ rowCount: number }
	);

const features = tableFeatures({
	rowSortingFeature,
	sortedRowModel: createSortedRowModel(),
	rowPaginationFeature,
	paginatedRowModel: createPaginatedRowModel(),
	rowSelectionFeature,
});

/** Strings compare like people expect ("Item 2" before "Item 10", case ignored); empty values always sort last. */
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
function compareValues(a: CellValue, b: CellValue): number {
	if (a instanceof Date) a = a.getTime();
	if (b instanceof Date) b = b.getTime();
	if (typeof a === "number" && typeof b === "number") return a - b;
	if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
	return collator.compare(String(a), String(b));
}
const isEmpty = (v: CellValue) => v === null || v === undefined || v === "" || v === "-";

function defaultCell(v: CellValue): React.ReactNode {
	if (isEmpty(v)) return "-";
	if (v instanceof Date) return v.toISOString();
	return String(v);
}

/**
 * Sets / removes URL search params. In server mode it navigates (the server renders the new page);
 * otherwise it only rewrites the address bar. Never touches history when nothing changes: a replaceState
 * fired while Next restores a back/forward navigation deadlocks its router (see ARCHITECTURE, Gotchas).
 */
export function useGridUrl() {
	const router = useNavRouter();
	const pathname = usePathname();
	const [pending, startTransition] = React.useTransition();
	const setParams = React.useCallback(
		(updates: Record<string, string | null | undefined>, opts: { navigate: boolean }) => {
			const current = new URLSearchParams(window.location.search);
			const next = new URLSearchParams(window.location.search);
			for (const [key, value] of Object.entries(updates)) {
				if (value === null || value === undefined || value === "") next.delete(key);
				else next.set(key, value);
			}
			if (next.toString() === current.toString()) return;
			const qs = next.toString();
			const url = qs ? `${pathname}?${qs}` : pathname;
			if (opts.navigate) startTransition(() => router.replace(url, { scroll: false }));
			// null state (not window.history.state) so Next picks up the new URL and useSearchParams follows it
			else window.history.replaceState(null, "", url);
		},
		[router, pathname]
	);
	return { setParams, pending };
}

export function DataGrid<T extends RowData>(props: DataGridProps<T>) {
	const { columns, data, getRowId, rowHref, selectable = false, selectedIds, onSelectedIdsChange, selectAllScope = "page", emptyMessage = "No records to display", rowClassName, className } = props;
	const server = props.mode === "server";
	const inUrl = server || ("urlSync" in props && !!props.urlSync);
	const pageSizeOptions = props.pageSizeOptions ?? DEFAULT_PAGE_SIZE_OPTIONS;
	const defaultPageSize = props.defaultPageSize ?? pageSizeOptions[0];
	const sortableIds = React.useMemo(() => columns.filter((c) => c.sortable ?? (!server && !!c.value)).map((c) => c.id), [columns, server]);

	// ── State: from the URL, or local ──
	const searchParams = useSearchParams();
	const { setParams, pending: navPending } = useGridUrl();
	const [local, setLocal] = React.useState<GridState>({ page: 1, size: defaultPageSize, sort: props.defaultSort ?? null });
	const urlState = React.useMemo(
		() => parseGridParams(searchParams, { pageSizeOptions, defaultPageSize, sortable: sortableIds, defaultSort: props.defaultSort ?? null }),
		[searchParams, pageSizeOptions, defaultPageSize, sortableIds, props.defaultSort]
	);
	const state = inUrl ? urlState : local;
	const rowCount = server ? props.rowCount : data.length;
	const page = clampPage(state.page, rowCount, state.size);
	const pageCount = Math.max(1, Math.ceil(rowCount / state.size));

	const update = (next: Partial<GridState>) => {
		const merged = { ...state, page, ...next };
		if (!inUrl) {
			setLocal(merged);
			return;
		}
		setParams(
			{
				[GRID_PAGE_KEY]: merged.page > 1 ? String(merged.page) : null,
				[GRID_SIZE_KEY]: merged.size !== defaultPageSize ? String(merged.size) : null,
				[GRID_SORT_KEY]: sortToParam(merged.sort) === sortToParam(props.defaultSort ?? null) ? null : sortToParam(merged.sort),
			},
			{ navigate: server }
		);
	};

	// Click cycle per header: ascending, descending, back to the list's default order.
	const toggleSort = (id: string) => {
		const s = state.sort;
		const nextSort: GridSort = !s || s.id !== id ? { id, desc: false } : !s.desc ? { id, desc: true } : (props.defaultSort ?? null);
		update({ sort: nextSort, page: 1 });
	};

	// ── TanStack table (sorting + paging in client mode, selection in both) ──
	const columnDefs = React.useMemo<ColumnDef<typeof features, T>[]>(
		() =>
			columns.map((c) => ({
				id: c.id,
				accessorFn: c.value ? (row: T) => c.value!(row) ?? null : () => null,
				enableSorting: sortableIds.includes(c.id),
				sortUndefined: "last" as const,
				sortFn: (a, b, columnId) => {
					const va = a.getValue(columnId) as CellValue;
					const vb = b.getValue(columnId) as CellValue;
					// Empty values last in both directions (TanStack flips the result for descending)
					const ea = isEmpty(va);
					const eb = isEmpty(vb);
					if (ea || eb) return ea === eb ? 0 : (ea ? 1 : -1) * (state.sort?.desc ? -1 : 1);
					return compareValues(va, vb);
				},
			})),
		[columns, sortableIds, state.sort?.desc]
	);

	const sorting = React.useMemo<SortingState>(() => (state.sort ? [{ id: state.sort.id, desc: state.sort.desc }] : []), [state.sort]);
	const pagination = React.useMemo<PaginationState>(() => ({ pageIndex: page - 1, pageSize: state.size }), [page, state.size]);
	const rowSelection = React.useMemo<RowSelectionState>(() => Object.fromEntries((selectedIds ?? []).map((id) => [id, true as const])), [selectedIds]);

	const table = useTable({
		features,
		columns: columnDefs,
		data,
		getRowId: (row: T) => getRowId(row),
		state: { sorting, pagination, rowSelection },
		onSortingChange: (u: Updater<SortingState>) => {
			const next = typeof u === "function" ? u(sorting) : u;
			update({ sort: next[0] ? { id: next[0].id, desc: next[0].desc } : null, page: 1 });
		},
		onPaginationChange: (u: Updater<PaginationState>) => {
			const next = typeof u === "function" ? u(pagination) : u;
			update({ page: next.pageIndex + 1, size: next.pageSize });
		},
		onRowSelectionChange: (u: Updater<RowSelectionState>) => {
			const next = typeof u === "function" ? u(rowSelection) : u;
			onSelectedIdsChange?.(Object.keys(next).filter((id) => next[id]));
		},
		enableRowSelection: selectable,
		enableMultiSort: false,
		autoResetPageIndex: false,
		manualSorting: server,
		manualPagination: server,
		rowCount,
	});

	const rows = table.getRowModel().rows;
	const allSelected = selectAllScope === "all" ? table.getIsAllRowsSelected() : table.getIsAllPageRowsSelected();
	const someSelected = selectAllScope === "all" ? table.getIsSomeRowsSelected() : table.getIsSomePageRowsSelected();
	const toggleAll = (checked: boolean) => (selectAllScope === "all" ? table.toggleAllRowsSelected(checked) : table.toggleAllPageRowsSelected(checked));

	const linkColumn = props.linkColumn ?? columns[0]?.id;
	const colCount = columns.length + (selectable ? 1 : 0);
	const first = rowCount === 0 ? 0 : (page - 1) * state.size + 1;
	const last = Math.min(page * state.size, rowCount);
	const busy = navPending || !!props.pending;
	const alignClass = (a?: GridColumn<T>["align"]) => (a === "right" ? "text-right" : a === "center" ? "text-center" : undefined);

	return (
		<div className={cn("bg-white", className)} data-slot='data-grid'>
			<Table aria-busy={busy || undefined}>
				<TableHeader>
					<TableRow className='hover:bg-transparent'>
						{selectable && (
							<TableHead className='w-10'>
								<input
									type='checkbox'
									aria-label={selectAllScope === "all" ? "Select all rows" : "Select all rows on this page"}
									className='h-4 w-4 cursor-pointer align-middle accent-primary'
									checked={allSelected}
									ref={(el) => {
										if (el) el.indeterminate = !allSelected && someSelected;
									}}
									onChange={(e) => toggleAll(e.target.checked)}
									disabled={rows.length === 0}
								/>
							</TableHead>
						)}
						{columns.map((c) => {
							const sortable = sortableIds.includes(c.id);
							const active = state.sort?.id === c.id ? state.sort : null;
							const Icon = !active ? ArrowUpDown : active.desc ? ArrowDown : ArrowUp;
							return (
								<TableHead key={c.id} className={cn(alignClass(c.align), c.className)} aria-sort={active ? (active.desc ? "descending" : "ascending") : undefined}>
									{sortable ? (
										<button
											type='button'
											onClick={() => toggleSort(c.id)}
											className={cn("inline-flex items-center gap-1 rounded-sm text-left hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", c.align === "right" && "flex-row-reverse text-right", active && "text-primary")}>
											{c.header}
											<Icon className={cn("h-3.5 w-3.5 shrink-0", !active && "opacity-40")} aria-hidden />
										</button>
									) : (
										c.header
									)}
								</TableHead>
							);
						})}
					</TableRow>
				</TableHeader>
				<TableBody className={cn(busy && "opacity-60 transition-opacity")}>
					{rows.length === 0 ? (
						<TableRow className='hover:bg-transparent'>
							<TableCell colSpan={colCount} className='text-center text-muted-foreground py-8 whitespace-normal'>
								{emptyMessage}
							</TableCell>
						</TableRow>
					) : (
						rows.map((row) => {
							const original = row.original;
							const href = rowHref?.(original) ?? null;
							const selected = row.getIsSelected();
							return (
								<LinkRow key={row.id} href={href} data-state={selected ? "selected" : undefined} className={rowClassName?.(original)}>
									{selectable && (
										<TableCell className='w-10'>
											<input
												type='checkbox'
												aria-label='Select row'
												className='h-4 w-4 cursor-pointer align-middle accent-primary'
												checked={selected}
												disabled={!row.getCanSelect()}
												onChange={row.getToggleSelectedHandler()}
											/>
										</TableCell>
									)}
									{columns.map((c) => {
										const content = c.cell ? c.cell(original) : defaultCell(c.value?.(original));
										return (
											<TableCell key={c.id} className={cn(alignClass(c.align), c.className, c.cellClassName?.(original))}>
												{href && c.id === linkColumn ? (
													<Link href={href} prefetch={false} className='hover:underline focus-visible:underline focus-visible:outline-none'>
														{content}
													</Link>
												) : (
													content
												)}
											</TableCell>
										);
									})}
								</LinkRow>
							);
						})
					)}
				</TableBody>
			</Table>

			<div className='flex flex-wrap items-center justify-end gap-x-6 gap-y-2 border-t px-3 py-2 text-sm text-gray-600'>
				<label className='flex items-center gap-2'>
					Rows per page
					<select className='h-8 rounded-md border border-input bg-white px-2 text-sm' value={state.size} onChange={(e) => update({ size: Number(e.target.value), page: 1 })}>
						{pageSizeOptions.map((n) => (
							<option key={n} value={n}>
								{n}
							</option>
						))}
					</select>
				</label>
				<span>
					<span translate='no'>
						{first}-{last}
					</span>{" "}
					of <span translate='no'>{rowCount}</span>
				</span>
				<div className='flex items-center gap-1'>
					<Button type='button' variant='ghost' size='icon' className='h-8 w-8' aria-label='First page' disabled={page <= 1} onClick={() => update({ page: 1 })}>
						<ChevronsLeft className='h-4 w-4' />
					</Button>
					<Button type='button' variant='ghost' size='icon' className='h-8 w-8' aria-label='Previous page' disabled={page <= 1} onClick={() => update({ page: page - 1 })}>
						<ChevronLeft className='h-4 w-4' />
					</Button>
					<Button type='button' variant='ghost' size='icon' className='h-8 w-8' aria-label='Next page' disabled={page >= pageCount} onClick={() => update({ page: page + 1 })}>
						<ChevronRight className='h-4 w-4' />
					</Button>
					<Button type='button' variant='ghost' size='icon' className='h-8 w-8' aria-label='Last page' disabled={page >= pageCount} onClick={() => update({ page: pageCount })}>
						<ChevronsRight className='h-4 w-4' />
					</Button>
				</div>
			</div>
		</div>
	);
}
