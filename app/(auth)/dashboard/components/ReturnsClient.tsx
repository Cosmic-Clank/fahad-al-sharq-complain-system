"use client";

import React, { useMemo, useState } from "react";
import { Undo2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { RequestDateFilter, useRequestDateRange, type DateFilterLabels } from "./RequestDateFilter";
import { isInRange } from "@/lib/request-date-range";
import { countReturns, RETURN_STATUS_LABEL, type ReturnStatus } from "@/lib/inventory-return";
import { ReturnCard, type ReturnCardData } from "./ReturnCard";
import InventoryExportButtons from "./InventoryExportButtons";

const LABELS: DateFilterLabels = { one: "return", many: "returns", approved: "Received" };

/** Returns list for the warehouse: date range (same filter as the request lists) + status tabs. */
export function ReturnsClient({ returns }: { returns: ReturnCardData[] }) {
	const [filter, setFilter] = useState<"ALL" | ReturnStatus>("PENDING");
	const range = useRequestDateRange();

	const inRange = useMemo(() => returns.filter((r) => isInRange(r.createdAt, range)), [returns, range]);
	const counts = useMemo(() => countReturns(inRange), [inRange]);
	const shown = useMemo(() => (filter === "ALL" ? inRange : inRange.filter((r) => r.status === filter)), [inRange, filter]);

	const tabs: { value: "ALL" | ReturnStatus; label: string; count: number }[] = [
		{ value: "ALL", label: "All Returns", count: counts.requests },
		{ value: "PENDING", label: RETURN_STATUS_LABEL.PENDING, count: counts.pending },
		{ value: "RECEIVED", label: RETURN_STATUS_LABEL.RECEIVED, count: counts.approved },
		{ value: "REJECTED", label: RETURN_STATUS_LABEL.REJECTED, count: counts.rejected },
		...(counts.cancelled > 0 ? [{ value: "CANCELLED" as const, label: RETURN_STATUS_LABEL.CANCELLED, count: counts.cancelled }] : []),
	];

	return (
		<>
			<RequestDateFilter counts={counts} labels={LABELS} />
			<div className='flex gap-2 flex-wrap items-center'>
				{tabs.map((t) => (
					<Button key={t.value} variant={filter === t.value ? "default" : "outline"} onClick={() => setFilter(t.value)} className='flex gap-2' data-testid={`tab-${t.value}`}>
						{t.label}
						<Badge variant='secondary' className='ml-1'>
							{t.count}
						</Badge>
					</Button>
				))}
				<div className='ml-auto'>
					<InventoryExportButtons request={{ kind: "returns", status: filter, range: range.key, from: range.key === "custom" ? (range.from ?? undefined) : undefined, to: range.key === "custom" ? (range.to ?? undefined) : undefined }} />
				</div>
			</div>

			{shown.length === 0 ? (
				<Card className='p-8 text-center'>
					<Undo2 className='h-12 w-12 text-gray-300 mx-auto mb-4' />
					<p className='text-gray-500'>
						{returns.length === 0 ? "No returns yet" : range.key !== "all" ? "No returns in this period" : `No ${filter === "ALL" ? "" : RETURN_STATUS_LABEL[filter].toLowerCase() + " "}returns`}
					</p>
				</Card>
			) : (
				<div className='space-y-3'>
					{shown.map((r) => (
						<ReturnCard key={`${r.id}-${r.status}`} ret={r} viewer='warehouse' />
					))}
				</div>
			)}
		</>
	);
}
