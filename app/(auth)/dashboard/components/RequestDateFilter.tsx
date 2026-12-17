"use client";

import React from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useNavRouter } from "@/lib/use-nav-router";
import { CalendarDays } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { RANGE_PRESETS, resolveRange } from "@/lib/request-date-range";

export interface RequestCounts {
	/** Requests in the range (a grouped request counts once). */
	requests: number;
	pending: number;
	approved: number;
	rejected: number;
	/** Multi-item requests decided line by line (some approved, some rejected). */
	partial?: number;
	/** Item lines in the range, shown only when it differs from `requests` (grouped requests). */
	lines?: number;
}

/** The range chosen in the URL (?range=…&from=…&to=…), resolved to Dubai days. */
export function useRequestDateRange() {
	const sp = useSearchParams();
	return resolveRange({ range: sp.get("range"), from: sp.get("from"), to: sp.get("to") });
}

/**
 * Date filter for the inventory-request lists: presets, a custom range or a
 * single day (fill only "From"), plus the number of requests in the range.
 * The range is kept in the URL, so it survives a reload and can be shared.
 */
/** Wording of the filter; the default is for inventory requests (the returns lists pass their own). */
export interface DateFilterLabels {
	one: string;
	many: string;
	approved: string;
}

const REQUEST_LABELS: DateFilterLabels = { one: "request", many: "requests", approved: "Approved" };

export function RequestDateFilter({ counts, labels = REQUEST_LABELS }: { counts: RequestCounts; labels?: DateFilterLabels }) {
	const router = useNavRouter();
	const pathname = usePathname();
	const sp = useSearchParams();
	const range = useRequestDateRange();

	const push = (next: { range?: string; from?: string; to?: string }) => {
		const params = new URLSearchParams(sp.toString());
		for (const k of ["range", "from", "to"]) params.delete(k);
		if (next.range && next.range !== "all") params.set("range", next.range);
		if (next.from) params.set("from", next.from);
		if (next.to) params.set("to", next.to);
		const qs = params.toString();
		router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
	};

	const onDate = (field: "from" | "to", value: string) => {
		const from = field === "from" ? value : range.from || "";
		const to = field === "to" ? value : range.to || "";
		if (!from && !to) return push({});
		push({ range: "custom", from, to });
	};

	const filtered = range.key !== "all";

	return (
		<Card className='p-4 space-y-4'>
			<div className='flex flex-wrap items-end gap-x-6 gap-y-3'>
				<div className='flex flex-wrap gap-2'>
					{RANGE_PRESETS.map((p) => (
						<Button key={p.key} size='sm' variant={range.key === p.key ? "default" : "outline"} onClick={() => push({ range: p.key })}>
							{p.label}
						</Button>
					))}
				</div>
				<div className='flex flex-wrap items-end gap-3'>
					<label className='text-xs font-medium text-gray-600 block'>
						From
						<Input type='date' className='mt-1 w-40' value={range.from ?? ""} onChange={(e) => onDate("from", e.target.value)} />
					</label>
					<label className='text-xs font-medium text-gray-600 block'>
						To
						<Input type='date' className='mt-1 w-40' value={range.to ?? ""} onChange={(e) => onDate("to", e.target.value)} />
					</label>
					{range.key === "custom" && (
						<Button size='sm' variant='ghost' onClick={() => push({})}>
							Clear
						</Button>
					)}
				</div>
			</div>
			<p className='text-xs text-gray-500 -mt-2'>Dates are Dubai days. Fill only &quot;From&quot; to see a single day.</p>

			<div className='flex flex-wrap items-center gap-x-8 gap-y-2 border-t pt-3' data-testid='request-counts'>
				<div className='flex items-baseline gap-2'>
					<CalendarDays className='h-5 w-5 text-primary self-center' />
					<span className='text-2xl font-bold text-primary' data-testid='request-count-total'>{counts.requests}</span>
					<span className='text-sm text-gray-600'>
						{counts.requests === 1 ? labels.one : labels.many} · {filtered ? range.label : "All time"}
					</span>
				</div>
				<div className='flex flex-wrap gap-4 text-sm'>
					<span className='text-yellow-700'>Pending <b>{counts.pending}</b></span>
					<span className='text-green-700'>{labels.approved} <b>{counts.approved}</b></span>
					<span className='text-red-700'>Rejected <b>{counts.rejected}</b></span>
					{!!counts.partial && <span className='text-blue-700'>Partly approved <b>{counts.partial}</b></span>}
					{counts.lines !== undefined && counts.lines !== counts.requests && (
						<span className='text-gray-600'>Items in these {labels.many} <b>{counts.lines}</b></span>
					)}
				</div>
			</div>
		</Card>
	);
}
