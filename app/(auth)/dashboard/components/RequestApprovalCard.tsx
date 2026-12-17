"use client";

import { showAlert } from "@/lib/notify";
import React, { useState } from "react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Package, CheckCircle, XCircle } from "lucide-react";
import { approveInventoryRequest, rejectInventoryRequest } from "./inventory-request-approval-actions";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import Image from "next/image";
import { formatQty } from "@/lib/inventory-units";
import { translateMessage } from "@/lib/messages-ar";
import { STOCK_LABEL } from "@/lib/inventory-request-building";
import { requestShortfall, splitRejection } from "@/lib/inventory-requests";
import { formatDubaiDate, formatDubaiDateTime } from "@/lib/dubai-time";
import RequestMovements from "./RequestMovements";
import type { InventoryRequestLine } from "./inventory-request-approval-actions";

interface RequestApprovalCardProps {
	request: InventoryRequestLine;
	approverId: number;
	/** "admin" | "inventory_manager": builds the links to the item history / transactions */
	role?: string;
	/** Draw attention to this card (opened from a stock-movement link) */
	highlight?: boolean;
	onApprovalChange?: () => void;
}

export function RequestApprovalCard({ request, approverId, role, highlight = false, onApprovalChange }: RequestApprovalCardProps) {
	const [isApproving, setIsApproving] = useState(false);
	const [isRejecting, setIsRejecting] = useState(false);
	const [rejectionReason, setRejectionReason] = useState("");
	const [isRejectionDialogOpen, setIsRejectionDialogOpen] = useState(false);

	const { notes: ownNotes, rejection } = splitRejection(request.notes);

	const handleApprove = async () => {
		try {
			setIsApproving(true);
			const result = await approveInventoryRequest(request.id, approverId);
			if (!result.success) {
				showAlert(result.message);
				return;
			}
			onApprovalChange?.();
		} catch (error) {
			console.error("Error approving request:", error);
			showAlert("Something went wrong. Please try again.");
		} finally {
			setIsApproving(false);
		}
	};

	const handleReject = async () => {
		try {
			setIsRejecting(true);
			const result = await rejectInventoryRequest(request.id, approverId, rejectionReason);
			if (!result.success) {
				showAlert(result.message);
				return;
			}
			setIsRejectionDialogOpen(false);
			setRejectionReason("");
			onApprovalChange?.();
		} catch (error) {
			console.error("Error rejecting request:", error);
			showAlert("Something went wrong. Please try again.");
		} finally {
			setIsRejecting(false);
		}
	};

	const getStatusColor = (status: string) => {
		switch (status) {
			case "PENDING":
				return "bg-yellow-100 text-yellow-800";
			case "APPROVED":
				return "bg-green-100 text-green-800";
			case "REJECTED":
				return "bg-red-100 text-red-800";
			default:
				return "bg-gray-100 text-gray-800";
		}
	};

	const isPending = request.status === "PENDING";
	// More requested than is in stock: it waits for a restock and can only be approved whole (the server refuses it too)
	const shortBy = isPending ? requestShortfall(request.quantity, request.inventory.quantity) : 0;
	return (
		<Card className={highlight ? "p-6 ring-2 ring-blue-400" : "p-6"} id={`request-${request.id}`}>
			<div className='grid grid-cols-1 lg:grid-cols-3 gap-4'>
				{/* Left Column - Item Info */}
				<div className='lg:col-span-1 space-y-3'>
					<div className='flex items-start gap-3'>
						{request.inventory.imageUrl ? (
							<div className='relative h-14 w-14 overflow-hidden rounded border bg-white'>
								<Image
									src={request.inventory.imageUrl}
									alt={request.inventory.itemName}
									fill
									sizes='56px'
									className='object-cover'
								/>
							</div>
						) : (
							<Package className='h-5 w-5 text-primary flex-shrink-0 mt-1' />
						)}
						<div>
							<h3 className='font-semibold text-lg'>{request.inventory.itemName}</h3>
							{request.inventory.itemCode && (
								<p className='text-sm text-gray-500'>{request.inventory.itemCode}</p>
							)}
						</div>
					</div>
					<div className='space-y-1 text-sm ml-7'>
						<p><span className='font-medium'>Item ID:</span> #{request.inventory.id}</p>
						<p><span className='font-medium'>Category:</span> {request.inventory.category || "N/A"}</p>
						<p><span className='font-medium'>Division:</span> {request.inventory.division === "DUBAI" ? "Dubai" : "Sharjah"}</p>
						<p><span className='font-medium'>Available Qty:</span> <span className='font-semibold text-blue-600'>{formatQty(request.inventory.quantity, request.inventory)}</span></p>
					</div>
					{shortBy > 0 && (
						<p className='ml-7 text-sm text-red-700 bg-red-50 border border-red-200 rounded p-2' data-testid='request-short' translate='no'>
							{translateMessage(`In stock: ${formatQty(request.inventory.quantity, request.inventory)}, short by ${formatQty(shortBy, request.inventory)}. Waiting for a restock: it can only be approved in full.`)}
						</p>
					)}
				</div>

				{/* Middle Column - Request Details */}
				<div className='lg:col-span-1 space-y-3'>
					<div>
						<p className='text-sm font-medium text-gray-600'>Requested By</p>
						<p className='mt-1 font-medium'>{request.employee.fullName}</p>
						<p className='text-sm text-gray-500'>@{request.employee.username}</p>
					</div>
					<div>
						<p className='text-sm font-medium text-gray-600'>Quantity Requested</p>
						<p className='mt-1 text-2xl font-bold text-primary'>{formatQty(request.quantity, request.inventory)}</p>
					</div>
					{/* buildingName is null on requests made before the Building field existed */}
					{request.buildingName !== null && request.buildingName !== undefined && (
						<div>
							<p className='text-sm font-medium text-gray-600'>Building</p>
							<p className='mt-1 text-sm font-medium'>
								{request.buildingName || STOCK_LABEL}
								{request.location ? ` · ${request.location}` : ""}
							</p>
							{request.technicianName && <p className='text-sm text-gray-500'>For: {request.technicianName}</p>}
						</div>
					)}
					{request.reason && (
						<div>
							<p className='text-sm font-medium text-gray-600'>Reason</p>
							<p className='mt-1 text-sm whitespace-pre-line'>{request.reason}</p>
						</div>
					)}
					{ownNotes && (
						<div>
							<p className='text-sm font-medium text-gray-600'>Notes</p>
							<p className='mt-1 text-sm whitespace-pre-line'>{ownNotes}</p>
						</div>
					)}
				</div>

				{/* Right Column - Status & Actions */}
				<div className='lg:col-span-1 space-y-4'>
					<div>
						<p className='text-sm font-medium text-gray-600 mb-2'>Status</p>
						<Badge className={`${getStatusColor(request.status)}`}>
							{request.status}
						</Badge>
					</div>

					{request.approvedBy && request.approver && (
						<div>
							<p className='text-sm font-medium text-gray-600 mb-1'>Reviewed By</p>
							<p className='font-medium text-sm'>{request.approver.fullName}</p>
							<p className='text-xs text-gray-500'>@{request.approver.username}</p>
							{request.approvedAt && (
								<p className='text-xs text-gray-500 mt-1'>{formatDubaiDateTime(new Date(request.approvedAt))}</p>
							)}
						</div>
					)}

					{request.status === "APPROVED" && <RequestMovements movements={request.movements} requestId={request.id} item={request.inventory} role={role} />}

					{rejection && (
						<div className='bg-red-50 border border-red-200 rounded p-3'>
							<p className='text-sm font-medium text-red-800'>Rejection Reason</p>
							<p className='text-sm text-red-700 mt-1'>{rejection}</p>
						</div>
					)}

					<div>
						<p className='text-xs text-gray-500 mb-2'>
							Requested on {formatDubaiDate(new Date(request.createdAt))}
						</p>
					</div>

					{/* Action Buttons */}
					{isPending && (
						<div className='flex gap-2 pt-2'>
							<Button
								size='sm'
								className='flex-1 bg-green-600 hover:bg-green-700'
								onClick={handleApprove}
								disabled={isApproving || shortBy > 0}
								title={shortBy > 0 ? translateMessage("Not enough stock yet. Approve after the item is restocked.") : undefined}
								data-testid='request-approve'
							>
								<CheckCircle className='h-4 w-4 mr-1' />
								{isApproving ? "Approving..." : "Approve"}
							</Button>
							<Dialog open={isRejectionDialogOpen} onOpenChange={(o) => !isRejecting && setIsRejectionDialogOpen(o)}>
								<DialogTrigger asChild>
									<Button size='sm' variant='destructive' className='flex-1'>
										<XCircle className='h-4 w-4 mr-1' />
										Reject
									</Button>
								</DialogTrigger>
								<DialogContent className='sm:max-w-md'>
									<DialogHeader>
										<DialogTitle>Reject Request</DialogTitle>
										<DialogDescription>
											Rejection request from {request.employee.fullName} for {request.inventory.itemName}
										</DialogDescription>
									</DialogHeader>
									<div className='space-y-3 py-2'>
										<div>
											<p className='text-sm font-medium mb-2'>Rejection Reason (Optional)</p>
											<Textarea
												placeholder='Enter the reason for rejection...'
												value={rejectionReason}
												onChange={(e) => setRejectionReason(e.target.value)}
												className='min-h-[100px]'
												disabled={isRejecting}
											/>
										</div>
									</div>
									<DialogFooter>
											<Button
												variant='outline'
												onClick={() => setIsRejectionDialogOpen(false)}
												disabled={isRejecting}
											>
												Cancel
											</Button>
											<Button
												variant='destructive'
												onClick={handleReject}
												disabled={isRejecting}
											>
												{isRejecting ? "Rejecting..." : "Confirm Rejection"}
											</Button>
									</DialogFooter>
								</DialogContent>
							</Dialog>
						</div>
					)}

				</div>
			</div>
		</Card>
	);
}
