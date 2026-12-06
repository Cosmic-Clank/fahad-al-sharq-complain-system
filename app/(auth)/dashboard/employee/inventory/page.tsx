import React from "react";
import { auth } from "@/auth";
import { getEmployeeInventoryRequests } from "../../components/inventory-request-actions";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Plus, Package } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { formatQty } from "@/lib/inventory-units";
import { requestBuildingLabel, splitRejection } from "@/lib/inventory-requests";
import { withRole } from "@/lib/page-guard";
import { dubaiDateString } from "@/lib/dubai-time";
import { isInRange, resolveRange } from "@/lib/request-date-range";
import { buildRequestEntries, countEntries, entryStatus, STATUS_LABEL, STATUS_STYLE } from "@/lib/inventory-request-groups";
import { RequestDateFilter } from "../../components/RequestDateFilter";

type RequestRow = Awaited<ReturnType<typeof getEmployeeInventoryRequests>>[number];

const statusColor = (status: string) => (STATUS_STYLE as Record<string, string>)[status] ?? "bg-gray-100 text-gray-800";

function ItemThumb({ item }: { item: RequestRow["inventory"] }) {
	return item.imageUrl ? (
		<div className='relative h-14 w-14 overflow-hidden rounded border bg-white shrink-0'>
			<Image src={item.imageUrl} alt={item.itemName} fill sizes='56px' className='object-cover' />
		</div>
	) : (
		<Package className='h-5 w-5 text-primary flex-shrink-0 mt-1' />
	);
}

/** A request with a single item. */
function SingleRequestCard({ request }: { request: RequestRow }) {
	const { notes, rejection } = splitRejection(request.notes);
	return (
		<Card className='p-6'>
			<div className='grid grid-cols-1 md:grid-cols-2 gap-4'>
				{/* Left Column */}
				<div className='space-y-2'>
					<div className='flex items-start gap-3'>
						<ItemThumb item={request.inventory} />
						<div>
							<h3 className='font-semibold text-lg'>{request.inventory.itemName}</h3>
							{request.inventory.itemCode && <p className='text-sm text-gray-500'>{request.inventory.itemCode}</p>}
						</div>
					</div>
					<div className='space-y-1 text-sm ml-7'>
						<p><span className='font-medium'>Quantity Requested:</span> {formatQty(request.quantity, request.inventory.unit)}</p>
						{requestBuildingLabel(request) && <p><span className='font-medium'>Building:</span> {requestBuildingLabel(request)}</p>}
						{request.reason && <p><span className='font-medium'>Reason:</span> {request.reason}</p>}
						{notes && <p><span className='font-medium'>Notes:</span> {notes}</p>}
						{rejection && <p className='text-red-700'><span className='font-medium'>Rejection reason:</span> {rejection}</p>}
					</div>
				</div>

				{/* Right Column */}
				<div className='space-y-3'>
					<div>
						<p className='text-sm font-medium text-gray-600'>Status</p>
						<Badge className={`${statusColor(request.status)} mt-1`}>{request.status}</Badge>
					</div>
					<div>
						<p className='text-sm font-medium text-gray-600'>Created</p>
						<p className='text-sm'>{dubaiDateString(new Date(request.createdAt))}</p>
					</div>
					{request.approvedAt && (
						<div>
							<p className='text-sm font-medium text-gray-600'>{request.status === "REJECTED" ? "Rejected By" : "Approved By"}</p>
							<p className='text-sm'>{request.approver?.fullName}</p>
						</div>
					)}
				</div>
			</div>
		</Card>
	);
}

/** Several items requested together for one apartment: one card, one row per item. */
function GroupRequestCard({ lines, groupId }: { lines: RequestRow[]; groupId: number }) {
	const first = lines[0];
	const status = entryStatus(lines);
	const { notes } = splitRejection(first.notes);
	return (
		<Card className='p-6 space-y-3' data-testid='my-request-group'>
			<div className='flex flex-wrap items-start justify-between gap-2'>
				<div className='space-y-1 text-sm'>
					<h3 className='font-semibold text-lg flex items-center gap-2'>
						<Package className='h-5 w-5 text-primary' />
						{lines.length} items{requestBuildingLabel(first) ? ` · ${requestBuildingLabel(first)}` : ""}
					</h3>
					{first.technicianName && <p><span className='font-medium'>For:</span> {first.technicianName}</p>}
					{first.reason && <p><span className='font-medium'>Reason:</span> {first.reason}</p>}
					{notes && <p><span className='font-medium'>Notes:</span> {notes}</p>}
					<p className='text-xs text-gray-500'>Created {dubaiDateString(new Date(first.createdAt))} · request group #{groupId}</p>
				</div>
				<Badge className={STATUS_STYLE[status]}>{STATUS_LABEL[status]}</Badge>
			</div>
			<div className='divide-y rounded border'>
				{lines.map((line) => {
					const { rejection } = splitRejection(line.notes);
					return (
						<div key={line.id} className='flex flex-wrap items-center gap-3 p-3'>
							<ItemThumb item={line.inventory} />
							<div className='min-w-[10rem] flex-1'>
								<p className='font-medium'>{line.inventory.itemName}</p>
								{line.inventory.itemCode && <p className='text-xs text-gray-500'>{line.inventory.itemCode}</p>}
							</div>
							<p className='text-sm'>{formatQty(line.quantity, line.inventory.unit)}</p>
							<div className='text-xs space-y-1 min-w-[8rem]'>
								<Badge className={statusColor(line.status)}>{line.status}</Badge>
								{line.approvedAt && line.approver && <p className='text-gray-500'>{line.approver.fullName}</p>}
								{rejection && <p className='text-red-700'>Rejection reason: {rejection}</p>}
							</div>
						</div>
					);
				})}
			</div>
		</Card>
	);
}

async function page({ searchParams }: { searchParams: Promise<{ range?: string; from?: string; to?: string }> }) {
	const sp = await searchParams;
	const session = await auth();
	const employeeId = (session?.user as any)?.id;

	if (!employeeId) {
		return <div>Error: Could not get user information</div>;
	}

	const allRequests = await getEmployeeInventoryRequests(employeeId);
	// Date range (Dubai days) from the URL. Several items requested together for one apartment
	// form one request; the range and the counts apply to those.
	const range = resolveRange(sp);
	const entries = buildRequestEntries(allRequests).filter((e) => isInRange(e.createdAt, range));
	const counts = countEntries(entries);

	return (
		<div className='p-4 space-y-4'>
			{/* Header */}
			<div className='p-6 bg-white rounded-sm border-t-4 border-primary'>
				<div className="flex items-center justify-between mb-2">
					<div className="flex items-center gap-2">
						<Package className="h-6 w-6 text-primary" />
						<h1 className='text-3xl font-bold'>My Inventory Requests</h1>
					</div>
					<Link href="/dashboard/employee/inventory/request">
						<Button className="flex items-center gap-2">
							<Plus className="h-4 w-4" />
							New Request
						</Button>
					</Link>
				</div>
				<p className='text-gray-600'>View and manage your inventory requests</p>
			</div>

			{allRequests.length > 0 && <RequestDateFilter counts={counts} />}

			{/* Request List */}
			{allRequests.length === 0 ? (
				<Card className='p-8 text-center'>
					<Package className="h-12 w-12 text-gray-300 mx-auto mb-4" />
					<p className='text-gray-500 mb-6'>No inventory requests yet</p>
					<Link href="/dashboard/employee/inventory/request">
						<Button size="lg" className="flex items-center gap-2 mx-auto">
							<Plus className="h-4 w-4" />
							Create Your First Request
						</Button>
					</Link>
				</Card>
			) : entries.length === 0 ? (
				<Card className='p-8 text-center'>
					<Package className="h-12 w-12 text-gray-300 mx-auto mb-4" />
					<p className='text-gray-500'>No requests in this period</p>
				</Card>
			) : (
				<div className='space-y-3'>
					{entries.map((entry) =>
						entry.groupId === null ? (
							<SingleRequestCard key={entry.key} request={entry.lines[0]} />
						) : (
							<GroupRequestCard key={entry.key} lines={entry.lines} groupId={entry.groupId} />
						),
					)}
				</div>
			)}
		</div>
	);
}

export default withRole(["EMPLOYEE"], page);
