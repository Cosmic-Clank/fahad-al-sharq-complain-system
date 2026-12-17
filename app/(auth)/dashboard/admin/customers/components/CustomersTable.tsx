"use client";

import React from "react";
import { Card } from "@/components/ui/card";
import EmptyState from "@/components/EmptyState";
import { DataGrid, type GridColumn } from "@/components/ui/data-grid";

type RowData = {
	/** Unique per row (two groups can share a displayed building name) */
	key: string;
	buildingName: string;
	apartmentNumber: string;
	complaintCount: number;
	thisMonthCount: number;
	/** ISO, for sorting */
	latestComplaintAt: string;
	/** Dubai date and time, for display */
	latestComplaintAtText: string;
	customerName: string;
	customerEmail: string;
	customerPhone: string;
	customerAddress: string;
};

const COLUMNS: GridColumn<RowData>[] = [
	{ id: "buildingName", header: "Building Name", value: (r) => r.buildingName || "-" }, // "" = private complaint without a building
	{ id: "apartmentNumber", header: "Apartment Number", value: (r) => r.apartmentNumber },
	{ id: "complaintCount", header: "Complaint Count", value: (r) => r.complaintCount, align: "right" },
	{
		id: "thisMonthCount",
		header: "This Month",
		value: (r) => r.thisMonthCount,
		align: "right",
		// Two or more complaints from the same apartment this month stand out
		cellClassName: (r) => (r.thisMonthCount >= 2 ? "bg-red-100 text-red-800 font-semibold" : undefined),
	},
	{ id: "latestComplaintAt", header: "Latest Complaint At", value: (r) => r.latestComplaintAt, cell: (r) => r.latestComplaintAtText },
	{ id: "customerName", header: "Customer Name", value: (r) => r.customerName },
	{ id: "customerEmail", header: "Customer Email", value: (r) => r.customerEmail },
	{ id: "customerPhone", header: "Customer Phone", value: (r) => r.customerPhone },
	{ id: "customerAddress", header: "Customer Address", value: (r) => r.customerAddress, className: "min-w-48 whitespace-normal" },
];

const rowId = (r: RowData) => r.key;

function CustomersTable({ data }: { data: RowData[] }) {
	if (data.length === 0) return <EmptyState>No customers yet. They appear here once complaints are submitted.</EmptyState>;
	return (
		<Card className='p-0 overflow-hidden'>
			<DataGrid columns={COLUMNS} data={data} getRowId={rowId} urlSync emptyMessage='No customers match.' />
		</Card>
	);
}

export default CustomersTable;
