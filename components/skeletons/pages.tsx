// Whole-page skeletons for the dashboard's `loading.tsx` files. Each one is the "UI standard" layout of a page type
// (docs/ARCHITECTURE.md): wrapper `p-4 space-y-4`, header strip, filters card, table / content cards.
//
//   ListPageSkeleton    list or report page: strip + filters (+ chips or stat tiles) + table card
//   CardListPageSkeleton  strip + a stack of item cards (requests, returns, notifications, my stock)
//   DetailPageSkeleton  one record: strip with meta + facts card + a table card (complaint, purchase order, item)
//   FormPageSkeleton    narrow centred form: strip + one card per field (create / edit / request screens)
//   ProfileTabSkeleton  the content of one employee-profile tab (under the profile's header and tab bar)
//   ProfilePageSkeleton the whole employee profile: strip + tab bar + a tab
import { Skeleton } from "@/components/ui/skeleton";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { CardSkeleton, FiltersSkeleton, HeaderSkeleton, ItemCardSkeleton, LoadingStatus, PillsSkeleton, StatChipsSkeleton, StatTilesSkeleton, TableSkeleton } from "./parts";

export function ListPageSkeleton({
	action = false,
	actionBelow = false,
	meta = false,
	lines = 1,
	filters = 3,
	chipRow = false,
	chips = false,
	tiles = 0,
	rows = 8,
	cols = 6,
	footer = true,
}: {
	/** The strip has a primary action button */
	action?: boolean;
	/** The button wraps under a long description */
	actionBelow?: boolean;
	/** The strip has a meta row (badges, a back link) */
	meta?: boolean;
	/** Lines the strip's description takes */
	lines?: number;
	/** Number of filter fields; 0 = no filters card */
	filters?: number;
	/** Emirate chip row inside the filters card (complaints lists) */
	chipRow?: boolean;
	/** Status chips row (complaints lists) */
	chips?: boolean;
	/** Number of stat tiles; 0 = none */
	tiles?: number;
	rows?: number;
	cols?: number;
	/** DataGrid footer (rows per page, pager) */
	footer?: boolean;
}) {
	return (
		<LoadingStatus className='p-4 space-y-4'>
			<HeaderSkeleton action={action} actionBelow={actionBelow} meta={meta} lines={lines} />
			{filters > 0 && <FiltersSkeleton fields={filters} chipRow={chipRow} />}
			{tiles > 0 && <StatTilesSkeleton count={tiles} />}
			{chips && <StatChipsSkeleton />}
			{rows > 0 && <TableSkeleton rows={rows} cols={cols} footer={footer} />}
		</LoadingStatus>
	);
}

export function CardListPageSkeleton({ action = false, lines = 1, filters = 0, pills = 0, cards = 4 }: { action?: boolean; lines?: number; filters?: number; /** A row of filter pills under the strip (Notifications, leave lists) */ pills?: number; cards?: number }) {
	return (
		<LoadingStatus className='p-4 space-y-4'>
			<HeaderSkeleton action={action} lines={lines} />
			{pills > 0 && <PillsSkeleton count={pills} />}
			{filters > 0 && <FiltersSkeleton fields={filters} />}
			<div className='space-y-3'>
				{Array.from({ length: cards }, (_, i) => (
					<ItemCardSkeleton key={i} />
				))}
			</div>
		</LoadingStatus>
	);
}

export function DetailPageSkeleton({ rows = 5, single = false }: { rows?: number; /** One tall white card with sections (the complaint page) instead of facts + table cards */ single?: boolean }) {
	if (single) {
		return (
			<LoadingStatus className='p-4 space-y-4'>
				<HeaderSkeleton meta />
				<div className='bg-white rounded-lg shadow-md p-6 space-y-6'>
					<div className='grid gap-x-8 gap-y-4 sm:grid-cols-2'>
						{Array.from({ length: rows * 2 }, (_, i) => (
							<div key={i} className='space-y-1'>
								<Skeleton className='h-3 w-24' />
								<Skeleton className='h-5 w-3/4' />
							</div>
						))}
					</div>
					<div className='flex flex-wrap gap-3'>
						{Array.from({ length: 4 }, (_, i) => (
							<Skeleton key={i} className='h-28 w-28' />
						))}
					</div>
					<div className='space-y-3'>
						{Array.from({ length: 3 }, (_, i) => (
							<div key={i} className='space-y-2 rounded-md border p-4'>
								<Skeleton className='h-4 w-40' />
								<Skeleton className='h-4 w-full' />
								<Skeleton className='h-4 w-2/3' />
							</div>
						))}
					</div>
				</div>
			</LoadingStatus>
		);
	}
	return (
		<LoadingStatus className='p-4 space-y-4'>
			<HeaderSkeleton meta />
			<Card className='p-6'>
				<div className='grid gap-x-8 gap-y-4 sm:grid-cols-2'>
					{Array.from({ length: rows * 2 }, (_, i) => (
						<div key={i} className='space-y-1'>
							<Skeleton className='h-3 w-24' />
							<Skeleton className='h-5 w-3/4' />
						</div>
					))}
				</div>
			</Card>
			<TableSkeleton rows={4} cols={5} footer={false} />
		</LoadingStatus>
	);
}

export function FormPageSkeleton({ fields = 5 }: { fields?: number }) {
	return (
		<LoadingStatus className='max-w-2xl mx-auto space-y-3 p-4'>
			<HeaderSkeleton />
			{Array.from({ length: fields }, (_, i) => (
				<div key={i} className='p-6 bg-white rounded-sm border-l-4 border-border space-y-2'>
					<div className='flex h-5 items-center'>
						<Skeleton className='h-4 w-32' />
					</div>
					<Skeleton className='h-9 w-full' />
				</div>
			))}
			<Skeleton className='h-9 w-28' />
		</LoadingStatus>
	);
}

/** The tab content only: use it for `employees/[slug]/loading.tsx`, where the profile header and tab bar are already on screen. */
export function ProfileTabSkeleton({ className }: { className?: string }) {
	return (
		<LoadingStatus className={cn("space-y-4", className)}>
			<div className='flex h-7 items-center'>
				<Skeleton className='h-5 w-48' />
			</div>
			<TableSkeleton rows={5} cols={5} footer={false} />
		</LoadingStatus>
	);
}

/** Tab names are placeholders: the real bar replaces them in place (13 tabs, py-2.5 text-sm, bottom border). */
const TAB_WIDTHS = ["w-16", "w-20", "w-20", "w-20", "w-14", "w-20", "w-32", "w-20", "w-12", "w-24", "w-20", "w-14", "w-24"];

export function ProfilePageSkeleton() {
	return (
		<LoadingStatus className='p-4 space-y-4'>
			<HeaderSkeleton action meta />
			<div className='overflow-x-auto'>
				<div className='flex min-w-max gap-1 border-b border-gray-200'>
					{TAB_WIDTHS.map((w, i) => (
						<div key={i} className='flex h-[41px] items-center px-4'>
							<Skeleton className={cn("h-4", w)} />
						</div>
					))}
				</div>
			</div>
			<div className='space-y-4'>
				<div className='flex h-7 items-center'>
					<Skeleton className='h-5 w-48' />
				</div>
				<TableSkeleton rows={5} cols={5} footer={false} />
			</div>
		</LoadingStatus>
	);
}

/** A report body for a `<Suspense>` fallback: stat tiles + a table card (the page's strip and filters are already on screen). */
export function ReportBodySkeleton({ tiles = 4, rows = 6, cols = 6 }: { tiles?: number; rows?: number; cols?: number }) {
	return (
		<LoadingStatus className='space-y-4'>
			{tiles > 0 && <StatTilesSkeleton count={tiles} />}
			<TableSkeleton rows={rows} cols={cols} footer={false} />
		</LoadingStatus>
	);
}

export { CardSkeleton };

/** A page that is one tool card (the Reports generator): strip + a `Card p-6` of label / control pairs. */
export function ToolPageSkeleton({ fields = 3 }: { fields?: number }) {
	return (
		<LoadingStatus className='p-4 space-y-4'>
			<HeaderSkeleton />
			<Card className='p-6'>
				<div className='grid gap-4 sm:grid-cols-2'>
					{Array.from({ length: fields }, (_, i) => (
						<div key={i} className='space-y-2'>
							<Skeleton className='h-4 w-28' />
							<Skeleton className='h-9 w-full' />
						</div>
					))}
				</div>
				<Skeleton className='h-9 w-36' />
			</Card>
		</LoadingStatus>
	);
}
