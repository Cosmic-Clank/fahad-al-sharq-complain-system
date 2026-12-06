"use client";

import React, { useMemo, useState } from "react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { RequestApprovalCard } from "./RequestApprovalCard";
import { Package, CheckCircle, XCircle, Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useRouter } from "next/navigation";
import { RequestDateFilter, useRequestDateRange } from "./RequestDateFilter";
import { isInRange } from "@/lib/request-date-range";
import { RequestGroupCard } from "./RequestGroupCard";
import { buildRequestEntries, countEntries } from "@/lib/inventory-request-groups";
import InventoryExportButtons from "./InventoryExportButtons";

interface RequestFilterClientProps {
	allRequests: any[];
	approverId: number;
}

export function RequestFilterClient({ allRequests, approverId }: RequestFilterClientProps) {
	const router = useRouter();
	const [selectedFilter, setSelectedFilter] = useState<"ALL" | string>("PENDING");
	const range = useRequestDateRange();

	// Rows -> requests (several items for one apartment form one request), then the date range
	// (Dubai days, from the URL); the status tabs and counts work inside it.
	const entries = useMemo(() => buildRequestEntries(allRequests), [allRequests]);
	const inRange = useMemo(() => entries.filter((e) => isInRange(e.createdAt, range)), [entries, range]);
	const counts = useMemo(() => countEntries(inRange), [inRange]);

	const requests = useMemo(() => {
		if (selectedFilter === "ALL") return inRange;
		return inRange.filter((e) => e.status === selectedFilter);
	}, [inRange, selectedFilter]);

	const handleApprovalChange = () => {
		router.refresh();
	};

	const filterButtons = [
		{ label: "All Requests", value: "ALL" as const, count: counts.requests },
		{ label: "Pending", value: "PENDING" as const, count: counts.pending, icon: Clock },
		{ label: "Approved", value: "APPROVED" as const, count: counts.approved, icon: CheckCircle },
		{ label: "Rejected", value: "REJECTED" as const, count: counts.rejected, icon: XCircle },
		// only shown once a multi-item request has been decided line by line
		...(counts.partial > 0 ? [{ label: "Partly approved", value: "PARTIAL" as const, count: counts.partial, icon: CheckCircle }] : []),
	];

	return (
		<>
			<RequestDateFilter counts={counts} />

			{/* Filter Buttons */}
			<div className='flex gap-2 flex-wrap items-center'>
				{filterButtons.map((btn) => {
					const Icon = btn.icon;
					return (
						<Button
							key={btn.value}
							variant={selectedFilter === btn.value ? "default" : "outline"}
							onClick={() => setSelectedFilter(btn.value)}
							className="flex gap-2"
						>
							{Icon && <Icon className="h-4 w-4" />}
							{btn.label}
							<Badge variant="secondary" className="ml-1">
								{btn.count}
							</Badge>
						</Button>
					);
				})}
				<div className='ml-auto'>
					<InventoryExportButtons request={{ kind: "requests", status: selectedFilter as "ALL" | "PENDING" | "APPROVED" | "REJECTED" | "PARTIAL", range: range.key, from: range.key === "custom" ? (range.from ?? undefined) : undefined, to: range.key === "custom" ? (range.to ?? undefined) : undefined }} />
				</div>
			</div>

			{/* Requests List */}
			{requests.length === 0 ? (
				<Card className='p-8 text-center'>
					<Package className="h-12 w-12 text-gray-300 mx-auto mb-4" />
					<p className='text-gray-500 mb-4'>
						{range.key !== "all"
							? `No ${selectedFilter === "ALL" ? "" : selectedFilter.toLowerCase() + " "}requests in this period`
							: selectedFilter === "ALL"
								? "No inventory requests yet"
								: `No ${selectedFilter.toLowerCase()} requests`}
					</p>
				</Card>
			) : (
				<div className='space-y-3'>
					{requests.map((entry) =>
						entry.groupId === null ? (
							<RequestApprovalCard key={entry.key} request={entry.lines[0]} approverId={approverId} onApprovalChange={handleApprovalChange} />
						) : (
							<RequestGroupCard key={entry.key} groupId={entry.groupId} lines={entry.lines} onApprovalChange={handleApprovalChange} />
						),
					)}
				</div>
			)}
		</>
	);
}
