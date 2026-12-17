"use client";

import React, { useState } from "react";
import Image from "next/image";
import { Package, CheckCircle, XCircle } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PendingButton } from "@/components/ui/pending-button";
import { usePendingAction } from "@/lib/use-pending-action";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { showAlert, toast } from "@/lib/notify";
import { formatQty } from "@/lib/inventory-units";
import { translateMessage } from "@/lib/messages-ar";
import { STOCK_LABEL } from "@/lib/inventory-request-building";
import { requestShortfall, splitRejection } from "@/lib/inventory-requests";
import { entryStatus, STATUS_LABEL, STATUS_STYLE, type EntryStatus } from "@/lib/inventory-request-groups";
import { formatDubaiDate, formatDubaiDateTime } from "@/lib/dubai-time";
import RequestMovements from "./RequestMovements";
import {
	approveInventoryRequest,
	approveInventoryRequestGroup,
	getAllInventoryRequests,
	rejectInventoryRequest,
	rejectInventoryRequestGroup,
	type ApprovalResult,
} from "./inventory-request-approval-actions";

/** A "Reject" button that asks for an optional reason in a dialog. */
function RejectButton({ title, description, label, onReject, size = "sm", testId, disabled = false }: { title: string; description: string; label: string; onReject: (reason: string) => Promise<boolean>; size?: "sm" | "xs"; testId?: string; disabled?: boolean }) {
	const [open, setOpen] = useState(false);
	const [reason, setReason] = useState("");
	const reject = usePendingAction();
	const busy = reject.pending;
	return (
		<Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
			<DialogTrigger asChild>
				<Button size='sm' variant='destructive' className={size === "xs" ? "h-7 px-2 text-xs" : ""} data-testid={testId} disabled={disabled}>
					<XCircle className='h-4 w-4 mr-1' />
					{label}
				</Button>
			</DialogTrigger>
			<DialogContent className='sm:max-w-md'>
				<DialogHeader>
					<DialogTitle>{title}</DialogTitle>
					<DialogDescription>{description}</DialogDescription>
				</DialogHeader>
				<div className='space-y-3 py-2'>
					<div>
						<p className='text-sm font-medium mb-2'>Rejection Reason (Optional)</p>
						<Textarea placeholder='Enter the reason for rejection...' value={reason} onChange={(e) => setReason(e.target.value)} className='min-h-[100px]' disabled={busy} />
					</div>
				</div>
				<DialogFooter>
						<Button variant='outline' onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
						<PendingButton
							variant='destructive'
							pending={busy}
							onClick={() =>
								reject.run(async () => {
									if (await onReject(reason)) {
										setOpen(false);
										setReason("");
									}
								})
							}
						>
							Confirm Rejection
						</PendingButton>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

type RequestRow = Awaited<ReturnType<typeof getAllInventoryRequests>>[number];

interface RequestGroupCardProps {
	/** All lines of the request (rows sharing a groupId), with inventory/employee/approver included. */
	lines: RequestRow[];
	groupId: number;
	/** "admin" | "inventory_manager": builds the links to the item history / transactions */
	role?: string;
	/** Opened from a stock-movement link: ring the line (request id) that was linked */
	highlightLineId?: number | null;
	onApprovalChange?: () => void;
}

/** Approver view of a request with several items for one apartment: one card, one row per item. */
export function RequestGroupCard({ lines, groupId, role, highlightLineId = null, onApprovalChange }: RequestGroupCardProps) {
	const action = usePendingAction();
	const busy = action.pending;
	const first = lines[0];
	const status = entryStatus(lines);
	const pendingLines = lines.filter((l) => l.status === "PENDING");
	const shortLineCount = pendingLines.filter((l) => requestShortfall(l.quantity, l.inventory.quantity) > 0).length;
	const { notes: ownNotes } = splitRejection(first.notes);

	// One lock for every button of the card (approve/reject, whole group or one line); the clicked one shows the spinner
	const run = async (key: string, call: () => Promise<ApprovalResult>, quiet = false): Promise<boolean> => {
		const done = await action.run(async () => {
			const result = await call();
			if (!result.success) {
				showAlert(result.message);
				return false;
			}
			if (!quiet) toast.success(result.message);
			onApprovalChange?.();
			return true;
		}, key);
		return done === true;
	};

	return (
		<Card className='p-6 space-y-4' data-testid='request-group-card'>
			<div className='flex flex-wrap items-start justify-between gap-3'>
				<div className='space-y-1'>
					<div className='flex items-center gap-2'>
						<Package className='h-5 w-5 text-primary' />
						<h3 className='font-semibold text-lg'>{lines.length} items for one apartment</h3>
						<Badge className={STATUS_STYLE[status]}>{STATUS_LABEL[status]}</Badge>
					</div>
					<p className='text-sm'>
						<span className='font-medium'>Requested by:</span> {first.employee.fullName} <span className='text-gray-500'>@{first.employee.username}</span>
					</p>
					{first.buildingName !== null && first.buildingName !== undefined && (
						<p className='text-sm'>
							<span className='font-medium'>Building:</span> {first.buildingName || STOCK_LABEL}
							{first.location ? ` · ${first.location}` : ""}
							{first.technicianName ? ` · For: ${first.technicianName}` : ""}
						</p>
					)}
					{first.reason && <p className='text-sm whitespace-pre-line'><span className='font-medium'>Reason:</span> {first.reason}</p>}
					{ownNotes && <p className='text-sm whitespace-pre-line'><span className='font-medium'>Notes:</span> {ownNotes}</p>}
					<p className='text-xs text-gray-500'>Requested on {formatDubaiDate(new Date(first.createdAt))} · request group #{groupId}</p>
				</div>

				{pendingLines.length > 0 && (
					<div className='flex gap-2'>
						<PendingButton
							size='sm'
							className='bg-green-600 hover:bg-green-700'
							pending={action.is("group-approve")}
							disabled={busy}
							onClick={() => run("group-approve", () => approveInventoryRequestGroup(groupId))}
							data-testid='group-approve'
						>
							<CheckCircle className='h-4 w-4 mr-1' />
							{lines.length === pendingLines.length ? "Approve all" : `Approve remaining (${pendingLines.length})`}
						</PendingButton>
						<RejectButton
							disabled={busy}
							title='Reject Request'
							description={`Reject ${pendingLines.length === 1 ? "the remaining item" : `all ${pendingLines.length} pending items`} requested by ${first.employee.fullName}`}
							label={lines.length === pendingLines.length ? "Reject all" : `Reject remaining (${pendingLines.length})`}
							testId='group-reject'
							onReject={(reason) => run("group-reject", () => rejectInventoryRequestGroup(groupId, reason))}
						/>
					</div>
				)}
			</div>

			{shortLineCount > 0 && (
				<p className='text-sm text-red-700 bg-red-50 border border-red-200 rounded p-2' data-testid='group-short' translate='no'>
					{translateMessage(`${shortLineCount} ${shortLineCount === 1 ? "item is" : "items are"} above the current stock. They wait for a restock and can only be approved in full. "Approve all" is refused until every item is covered; approve the covered items one by one meanwhile.`)}
				</p>
			)}

			<div className='divide-y rounded border'>
				{lines.map((line) => {
					const { rejection } = splitRejection(line.notes);
					const shortBy = line.status === "PENDING" ? requestShortfall(line.quantity, line.inventory.quantity) : 0;
						const short = shortBy > 0;
					const lineStatus = line.status as EntryStatus;
					return (
						<div key={line.id} id={`request-${line.id}`} className={`flex flex-wrap items-center gap-3 p-3${highlightLineId === line.id ? " ring-2 ring-inset ring-blue-400" : ""}`} data-testid='group-line'>
							{line.inventory.imageUrl ? (
								<div className='relative h-10 w-10 overflow-hidden rounded border bg-white shrink-0'>
									<Image src={line.inventory.imageUrl} alt={line.inventory.itemName} fill sizes='40px' className='object-cover' />
								</div>
							) : (
								<Package className='h-5 w-5 text-gray-400 shrink-0' />
							)}
							<div className='min-w-[10rem] flex-1'>
								<p className='font-medium'>{line.inventory.itemName}</p>
								{line.inventory.itemCode && <p className='text-xs text-gray-500'>{line.inventory.itemCode}</p>}
							</div>
							<div className='text-sm'>
								<p>
									<span className='text-gray-500'>Requested:</span> <b>{formatQty(line.quantity, line.inventory)}</b>
								</p>
								<p className={short ? "text-red-600" : "text-gray-500"} data-testid={short ? "line-short" : undefined} translate='no'>
									{translateMessage(short ? `In stock: ${formatQty(line.inventory.quantity, line.inventory)}, short by ${formatQty(shortBy, line.inventory)}` : `In stock: ${formatQty(line.inventory.quantity, line.inventory)}`)}
								</p>
							</div>
							<div className='text-xs space-y-1 min-w-[8rem]'>
								<Badge className={STATUS_STYLE[lineStatus] ?? "bg-gray-100 text-gray-800"}>{line.status}</Badge>
								{line.approver && line.status !== "PENDING" && (
									<p className='text-gray-500'>
										{line.approver.fullName}
										{line.approvedAt ? ` · ${formatDubaiDateTime(new Date(line.approvedAt))}` : ""}
									</p>
								)}
								{rejection && <p className='text-red-700'>{rejection}</p>}
								{line.status === "APPROVED" && <RequestMovements movements={line.movements} requestId={line.id} item={line.inventory} role={role} />}
							</div>
							{line.status === "PENDING" && (
								<div className='flex gap-2'>
									<PendingButton
										size='sm'
										className='h-7 px-2 text-xs bg-green-600 hover:bg-green-700'
										pending={action.is(`approve-${line.id}`)}
										disabled={busy || short}
										onClick={() => run(`approve-${line.id}`, () => approveInventoryRequest(line.id))}
										title={short ? translateMessage("Not enough stock yet. Approve after the item is restocked.") : undefined}
										data-testid='line-approve'
									>
										<CheckCircle className='h-3 w-3 mr-1' />
										Approve
									</PendingButton>
									<RejectButton
										disabled={busy}
										size='xs'
										title='Reject item'
										description={`Reject ${line.inventory.itemName} requested by ${line.employee.fullName}`}
										label='Reject'
										testId='line-reject'
										onReject={(reason) => run(`reject-${line.id}`, () => rejectInventoryRequest(line.id, undefined, reason))}
									/>
								</div>
							)}
						</div>
					);
				})}
			</div>
		</Card>
	);
}
