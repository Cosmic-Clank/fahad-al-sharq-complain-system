// URL state of a DataGrid (components/ui/data-grid.tsx): page, rows per page and sort live in the address bar
// (?page=2&size=20&sort=-createdAt), so the back button and a refresh come back to the same view.
// Client-safe: server pages use parseGridParams to read the same values the grid writes.

export const GRID_PAGE_KEY = "page";
export const GRID_SIZE_KEY = "size";
export const GRID_SORT_KEY = "sort";

export const DEFAULT_PAGE_SIZE_OPTIONS = [10, 15, 20, 25, 30] as const;

/** A sort on one column; null = the list's own default order. */
export type GridSort = { id: string; desc: boolean } | null;

export type GridState = { page: number; size: number; sort: GridSort };

type ParamSource = { get(name: string): string | null } | Record<string, string | string[] | undefined>;

function read(source: ParamSource, key: string): string | null {
	if (typeof (source as { get?: unknown }).get === "function") return (source as { get(name: string): string | null }).get(key);
	const v = (source as Record<string, string | string[] | undefined>)[key];
	return Array.isArray(v) ? (v[0] ?? null) : (v ?? null);
}

/**
 * Page / size / sort from URL search params (URLSearchParams, useSearchParams() or a page's awaited searchParams).
 * Anything invalid falls back to the default: page 1, the first allowed size, no sort (or `defaultSort`).
 * `sortable` lists the column ids that may be sorted on; any other sort is ignored.
 */
export function parseGridParams(
	source: ParamSource,
	opts: { pageSizeOptions?: readonly number[]; defaultPageSize?: number; sortable?: readonly string[]; defaultSort?: GridSort } = {}
): GridState {
	const sizes = opts.pageSizeOptions ?? DEFAULT_PAGE_SIZE_OPTIONS;
	const defaultSize = opts.defaultPageSize ?? sizes[0];

	const pageText = read(source, GRID_PAGE_KEY) ?? "";
	const page = /^\d{1,6}$/.test(pageText) && Number(pageText) > 0 ? Number(pageText) : 1;

	const sizeText = read(source, GRID_SIZE_KEY) ?? "";
	const size = /^\d{1,4}$/.test(sizeText) && sizes.includes(Number(sizeText)) ? Number(sizeText) : defaultSize;

	const sortText = read(source, GRID_SORT_KEY) ?? "";
	let sort: GridSort = opts.defaultSort ?? null;
	if (sortText) {
		const desc = sortText.startsWith("-");
		const id = desc ? sortText.slice(1) : sortText;
		if (/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(id) && (!opts.sortable || opts.sortable.includes(id))) sort = { id, desc };
	}
	return { page, size, sort };
}

/** "createdAt" / "-createdAt" for the URL; null when unsorted. */
export function sortToParam(sort: GridSort): string | null {
	return sort ? `${sort.desc ? "-" : ""}${sort.id}` : null;
}

/** The page to show when `page` is past the end (e.g. a filter made the list shorter): the last page that exists. */
export function clampPage(page: number, rowCount: number, size: number): number {
	const pageCount = Math.max(1, Math.ceil(rowCount / size));
	return Math.min(Math.max(1, page), pageCount);
}
