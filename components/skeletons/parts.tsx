// Small skeleton pieces. They copy the real classes of the thing they stand for (PageHeader strip, filters Card,
// DataGrid / Table rows, stat chips and tiles), so the real content replaces them without a layout jump.
// Compose them into a page (`./pages.tsx`) or use one as the `fallback` of a <Suspense> boundary
// (wrap it in <LoadingStatus> there). Widths are fixed, never random, so server and client markup match.
import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

/** The accessible wrapper of one loading screen: announces "Loading" once, the pieces inside are decoration. */
export function LoadingStatus({ children, className }: { children: ReactNode; className?: string }) {
	return (
		<div role='status' aria-live='polite' className={className}>
			<span className='sr-only'>Loading</span>
			{children}
		</div>
	);
}

/** Widths cycled over cells so the bars do not look like a grid of identical blocks. */
const BAR_WIDTHS = ["w-10", "w-24", "w-32", "w-20", "w-28", "w-16", "w-36", "w-24"];

/**
 * The `PageHeader` strip: icon + title, the description (`lines` text lines, 24 px each), optional meta row and action button.
 * Set `lines` to what the page's real description takes on a desktop screen (most are one line).
 */
export function HeaderSkeleton({ action = false, actionBelow = false, meta = false, lines = 1, className }: { action?: boolean; /** The button wraps under a long description (as on Buildings) */ actionBelow?: boolean; meta?: boolean; lines?: number; className?: string }) {
	return (
		<div className={cn("p-6 bg-white rounded-sm border-t-4 border-primary", action && "flex flex-wrap items-center justify-between gap-3", className)}>
			<div className={cn("min-w-0", actionBelow ? "basis-full" : "flex-1")}>
				<div className='flex h-9 items-center gap-2'>
					<Skeleton className='h-6 w-6 shrink-0' />
					<Skeleton className='h-7 w-56 max-w-full' />
				</div>
				{Array.from({ length: lines }, (_, i) => (
					<div key={i} className={cn("flex h-6 items-center", i === 0 && "mt-1")}>
						<Skeleton className={cn("h-4 max-w-full", i === lines - 1 && lines > 1 ? "w-1/3" : "w-[28rem]")} />
					</div>
				))}
				{meta && (
					<div className='mt-2 flex h-5 items-center gap-6'>
						<Skeleton className='h-4 w-36' />
						<Skeleton className='h-4 w-20' />
						<Skeleton className='h-4 w-32' />
					</div>
				)}
			</div>
			{action && <Skeleton className='h-9 w-32 shrink-0' />}
		</div>
	);
}

/** The filters bar: one `Card p-4` of label + control pairs (`chipRow` adds the emirate chip row the complaints lists have). */
export function FiltersSkeleton({ fields = 3, button = true, chipRow = false }: { fields?: number; button?: boolean; chipRow?: boolean }) {
	return (
		<Card className='p-4'>
			<div className={cn(chipRow && "space-y-4")}>
				{chipRow && (
					<div className='space-y-1'>
						<div className='flex h-4 items-center'>
							<Skeleton className='h-3 w-14' />
						</div>
						<div className='flex flex-wrap gap-2'>
							{["w-28", "w-20", "w-16", "w-20", "w-24"].map((w, i) => (
								<Skeleton key={i} className={cn("h-8", w)} />
							))}
						</div>
					</div>
				)}
				<div className='flex flex-wrap items-end gap-3'>
					{Array.from({ length: fields }, (_, i) => (
						<div key={i} className='space-y-1'>
							<div className='flex h-4 items-center'>
								<Skeleton className='h-3 w-12' />
							</div>
							<Skeleton className={cn("h-9", i === fields - 1 && fields > 3 ? "w-64 max-w-full" : "w-36")} />
						</div>
					))}
					{button && <Skeleton className='h-8 w-16' />}
				</div>
			</div>
		</Card>
	);
}

/** Filter pills (`rounded-full border px-3 py-1 text-sm`), as on Notifications and the leave lists. */
export function PillsSkeleton({ count = 2 }: { count?: number }) {
	return (
		<div className='flex gap-2'>
			{Array.from({ length: count }, (_, i) => (
				<Skeleton key={i} className='h-[30px] w-20 rounded-full' />
			))}
		</div>
	);
}

/** The status summary row of the complaints lists (`StatChip` badges). */
export function StatChipsSkeleton({ count = 4 }: { count?: number }) {
	return (
		<div className='flex flex-wrap items-center gap-2'>
			{Array.from({ length: count }, (_, i) => (
				<Skeleton key={i} className='h-[22px] w-28 rounded-md' />
			))}
			<Skeleton className='h-3 w-40' />
		</div>
	);
}

/** Stat tiles: `grid gap-3 sm:grid-cols-2 lg:grid-cols-N` of `Card p-4` (label + big number). */
export function StatTilesSkeleton({ count = 4 }: { count?: number }) {
	const cols = count >= 5 ? "sm:grid-cols-2 lg:grid-cols-5" : count === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2 lg:grid-cols-4";
	return (
		<div className={cn("grid gap-3", cols)}>
			{Array.from({ length: count }, (_, i) => (
				<Card key={i} className='p-4'>
					<div className='flex h-4 items-center'>
						<Skeleton className='h-3 w-28' />
					</div>
					<div className='flex h-8 items-center'>
						<Skeleton className='h-6 w-24' />
					</div>
				</Card>
			))}
		</div>
	);
}

/**
 * A table card: `Card p-0 overflow-hidden` around a header row, `rows` body rows and (by default) the
 * `DataGrid` footer. Row height is the real one (`TableCell p-2` + 20 px text), the header is `h-10`.
 */
export function TableSkeleton({ rows = 8, cols = 6, footer = true, card = true, className }: { rows?: number; cols?: number; footer?: boolean; card?: boolean; className?: string }) {
	const table = (
		<>
			<Table>
				<TableHeader>
					<TableRow>
						{Array.from({ length: cols }, (_, c) => (
							<TableHead key={c}>
								<Skeleton className={cn("h-4", c === 0 ? "w-8" : BAR_WIDTHS[(c + 1) % BAR_WIDTHS.length])} />
							</TableHead>
						))}
					</TableRow>
				</TableHeader>
				<TableBody>
					{Array.from({ length: rows }, (_, r) => (
						<TableRow key={r} className='hover:bg-transparent'>
							{Array.from({ length: cols }, (_, c) => (
								<TableCell key={c}>
									<Skeleton className={cn("h-5", c === 0 ? "w-8" : BAR_WIDTHS[(r + c) % BAR_WIDTHS.length])} />
								</TableCell>
							))}
						</TableRow>
					))}
				</TableBody>
			</Table>
			{footer && (
				<div className='flex flex-wrap items-center justify-end gap-x-6 gap-y-2 border-t px-3 py-2'>
					<Skeleton className='h-8 w-36' />
					<Skeleton className='h-5 w-20' />
					<Skeleton className='h-8 w-32' />
				</div>
			)}
		</>
	);
	return card ? <Card className={cn("p-0 overflow-hidden", className)}>{table}</Card> : <div className={className}>{table}</div>;
}

/** A content card (`Card p-6`): a title bar and `lines` text lines (the last one shorter). */
export function CardSkeleton({ lines = 3, className }: { lines?: number; className?: string }) {
	return (
		<Card className={cn("p-6", className)}>
			<Skeleton className='h-5 w-48' />
			<div className='space-y-2'>
				{Array.from({ length: lines }, (_, i) => (
					<Skeleton key={i} className={cn("h-4", i === lines - 1 ? "w-2/3" : "w-full")} />
				))}
			</div>
		</Card>
	);
}

/** A `p-4` item card with a picture-less two-column body, as in request, notification and return lists. */
export function ItemCardSkeleton() {
	return (
		<Card className='p-4 gap-3'>
			<div className='flex items-start justify-between gap-3'>
				<div className='space-y-2 flex-1'>
					<Skeleton className='h-5 w-56 max-w-full' />
					<Skeleton className='h-4 w-40 max-w-full' />
				</div>
				<Skeleton className='h-6 w-20 rounded-full' />
			</div>
			<Skeleton className='h-4 w-3/4' />
		</Card>
	);
}
