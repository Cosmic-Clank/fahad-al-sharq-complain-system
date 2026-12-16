"use client";

import { translateMessage } from "@/lib/messages-ar";
import { showAlert, askConfirm } from "@/lib/notify";
import React, { useState, useRef, useEffect, useTransition } from "react";
import { useNavRouter } from "@/lib/use-nav-router";
import { Phone, FileText, Calendar, Image as ImageIcon, CornerDownRight, XCircle, MessageSquare, User, PersonStandingIcon, PinIcon, House, Download, RotateCcw, Lock, Globe, Package, Video as VideoIcon } from "lucide-react";

import ComplaintResponseForm from "./ComplaintResponseForm";
import ComplaintInventoryForm from "./ComplaintInventoryForm";
import type { EmployeeStockItem } from "@/lib/employee-stock-server";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { addEndWorkTime, addStartWorkTime, deleteComplaint, deleteComplaintResponse, editComplaintResponse } from "./actions";
import { Loading } from "@/components/ui/loading";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import AssignmentForm from "./AssignmentForm";
import ComplaintChargeCard, { type ComplaintCharge } from "./ComplaintChargeCard";
import { generateComplaintPdfById } from "./reportActions";

// shadcn dialog + inputs
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";

// Signature canvas
import SignatureCanvas from "react-signature-canvas";
import { formatQty , type UnitRef } from "@/lib/inventory-units";

// Define the data type for a single complaint
interface ComplaintData {
	currentUser: { fullName: string; role: string };
	currentUserId?: number;
	/** The technician viewing the page: their own stock (empty for other roles) */
	myStock?: EmployeeStockItem[];
	id: string;
	isPrivate?: boolean;
	assignedTo?: { fullName: string; role: string } | null;
	customerName: string;
	customerPhone: string;
	buildingName: string;
	apartmentNumber: string;
	convenientTime: string;
	description: string;
	imagePaths: string[];
	videoPaths: string[];
	createdAt: string;
	responses: {
		id: string;
		response: string;
		createdAt: string;
		responder: { fullName: string; role: string };
		imagePaths: string[];
	}[];
	workTimes: {
		id: string;
		date: string;
		startTime: string;
		endTime: string;
		user: { fullName: string; role: string };
		customerInitials: string | null;
		workerInitials: string | null;
		workerSignatureBase64: string | null;
		customerSignatureBase64: string | null;
	};
	inventoryUsages: {
		id: string;
		quantityUsed: number;
		notes: string | null;
		createdAt: string;
		inventory: { itemName: string; itemCode: string | null; category: string | null; unit: UnitRef };
		employee: { fullName: string };
	}[];
	/** Private jobs, admins only: what the customer was charged */
	charge?: ComplaintCharge | null;
}

interface ComplaintCardProps {
	complaint: ComplaintData;
}

const ComplaintCard: React.FC<ComplaintCardProps> = ({ complaint }) => {
	const [showFullDescription, setShowFullDescription] = useState(false);
	const maxDescriptionLength = 150;

	const [isWorkTimesLoading, setIsWorkTimesLoading] = useState(false);
	const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);

	// dialog state + signature refs
	const [isEndDialogOpen, setIsEndDialogOpen] = useState(false);
	const workerSignaturePadRef = useRef<SignatureCanvas>(null);
	const customerSignaturePadRef = useRef<SignatureCanvas>(null);
	const [endError, setEndError] = useState<string | null>(null);

	// edit response state
	const [editingResponseId, setEditingResponseId] = useState<string | null>(null);
	const [editingResponseText, setEditingResponseText] = useState<string>("");
	const [isEditingLoading, setIsEditingLoading] = useState(false);

	// After a save, reload this page's data in place instead of reloading the whole browser page.
	const router = useNavRouter();
	const [isRefreshing, startRefresh] = useTransition();
	const refreshData = () => startRefresh(() => router.refresh());
	const workBusy = isWorkTimesLoading || isRefreshing;
	const editBusy = isEditingLoading || isRefreshing;
	// An edited response stays in its editor ("Saving...") until the refreshed text has arrived.
	const [closeEditorAfterRefresh, setCloseEditorAfterRefresh] = useState(false);
	useEffect(() => {
		if (closeEditorAfterRefresh && !isRefreshing) {
			setCloseEditorAfterRefresh(false);
			setEditingResponseId(null);
		}
	}, [closeEditorAfterRefresh, isRefreshing]);

	const toggleDescription = () => setShowFullDescription(!showFullDescription);

	const displayDescription = complaint.description.length > maxDescriptionLength && !showFullDescription ? `${complaint.description.substring(0, maxDescriptionLength)}...` : complaint.description;

	// confirm handler with signature capture
	const handleConfirmEndWork = async () => {
		setEndError(null);

		// Check if both signatures are drawn
		if (!workerSignaturePadRef.current || !customerSignaturePadRef.current || workerSignaturePadRef.current.isEmpty() || customerSignaturePadRef.current.isEmpty()) {
			setEndError("Please sign both signature pads.");
			return;
		}

		setIsWorkTimesLoading(true);
		try {
			// Get base64 signatures from the pads
			const workerSignatureBase64 = workerSignaturePadRef.current.toDataURL();
			const customerSignatureBase64 = customerSignaturePadRef.current.toDataURL();

			const fd = new FormData();
			fd.append("complaintId", complaint.id);
			fd.append("workerSignatureBase64", workerSignatureBase64);
			fd.append("customerSignatureBase64", customerSignatureBase64);

			const result = await addEndWorkTime(fd);

			if (result.success) {
				setIsEndDialogOpen(false);
				refreshData();
			} else {
				setEndError(translateMessage(result.message || "Could not end work. Please try again."));
			}
		} catch {
			setEndError("Something went wrong. Please try again.");
		} finally {
			setIsWorkTimesLoading(false);
		}
	};

	// Handle delete complaint
	const handleDeleteComplaint = async () => {
		setIsWorkTimesLoading(true);
		try {
			const result = await deleteComplaint(Number(complaint.id));
			if (result.success) {
				router.push("/dashboard");
			} else {
				showAlert(result.message || "Could not delete complaint. Please try again.");
			}
		} catch {
			showAlert("Something went wrong. Please try again.");
		} finally {
			setIsWorkTimesLoading(false);
		}
	};

	// Handle delete response
	const handleDeleteResponse = async (responseId: string) => {
		if (!askConfirm("Are you sure you want to delete this response?")) return;

		setIsEditingLoading(true);
		try {
			const result = await deleteComplaintResponse(responseId);
			if (result.success) {
				refreshData();
			} else {
				showAlert(result.message || "Could not delete response. Please try again.");
			}
		} catch {
			showAlert("Something went wrong. Please try again.");
		} finally {
			setIsEditingLoading(false);
		}
	};

	// Handle edit response
	const handleEditResponse = async (responseId: string) => {
		setIsEditingLoading(true);
		try {
			const result = await editComplaintResponse(responseId, editingResponseText);
			if (result.success) {
				setCloseEditorAfterRefresh(true);
				refreshData();
			} else {
				showAlert(result.message || "Could not update response. Please try again.");
			}
		} catch {
			showAlert("Something went wrong. Please try again.");
		} finally {
			setIsEditingLoading(false);
		}
	};

	return (
		<div className='bg-white rounded-lg shadow-md hover:shadow-lg transition-shadow duration-300 overflow-hidden'>
			{/* Header */}
			<div className='p-5 pb-3 border-b border-gray-100 bg-gray-50'>
				<div className='flex items-center gap-2 mb-1'>
					<h3 className='text-xl font-semibold text-gray-800'>{complaint.customerName}</h3>
					{complaint.isPrivate ? (
						<span className='inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-purple-100 text-purple-800'>
							<Lock className='w-3 h-3' /> Private
						</span>
					) : (
						<span className='inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-blue-100 text-blue-800'>
							<Globe className='w-3 h-3' /> Public
						</span>
					)}
				</div>
				<p className='text-xs text-gray-500 flex items-center'>
					<PersonStandingIcon className='w-3.5 h-3.5 mr-1 text-gray-400' />
					Assigned To:
					<span className='font-medium text-gray-700 ml-1'>{complaint.assignedTo ? complaint.assignedTo.fullName + " (" + complaint.assignedTo.role + ")" : "-"}</span>
					{complaint.currentUser.role === "ADMIN" && (
						<Popover>
							<PopoverTrigger asChild>
								<Button variant='ghost' className='p-1 text-gray-500 hover:text-gray-700'>
									<PinIcon className='w-4 h-4' />
								</Button>
							</PopoverTrigger>
							<PopoverContent>
								<AssignmentForm complaintId={Number(complaint.id)} />
							</PopoverContent>
						</Popover>
					)}
				</p>
				<p className='text-xs text-gray-500 flex items-center'>
					<FileText className='w-3.5 h-3.5 mr-1 text-gray-400' />
					Building Name: <span className='font-medium text-gray-700 ml-1'>{complaint.buildingName || "-"}</span>
				</p>
				<p className='text-xs text-gray-500 flex items-center'>
					<House className='w-3.5 h-3.5 mr-1 text-gray-400' />
					Apartment Number: <span className='font-medium text-gray-700 ml-1'>{complaint.apartmentNumber}</span>
				</p>
				<p className='text-xs text-gray-500 flex items-center'>
					<House className='w-3.5 h-3.5 mr-1 text-gray-400' />
					Convenient Time: <span className='font-medium text-gray-700 ml-1'>{complaint.convenientTime}</span>
				</p>
			</div>

			{complaint.charge && complaint.currentUser.role === "ADMIN" && <ComplaintChargeCard complaintId={Number(complaint.id)} charge={complaint.charge} />}

			{/* Body */}
			<div className='p-5'>
				<div className='grid grid-cols-1 sm:grid-cols-2 gap-y-3 gap-x-4 mb-5'>
					<div className='flex items-center text-gray-700'>
						<Phone className='w-3 h-3 mr-1 text-blue-500 ' />
						<span className='font-medium text-sm mr-1'>Phone:</span>
						<span className='text-sm'>{complaint.customerPhone}</span>
					</div>
				</div>

				<div className='mb-5 text-gray-700 leading-relaxed'>
					<p className='font-semibold text-gray-800 mb-2 flex items-center text-sm'>
						<CornerDownRight className='w-4 h-4 mr-2 text-purple-500' />
						Description:
					</p>
					<p className='whitespace-pre-wrap text-sm'>
						{displayDescription}
						{complaint.description.length > maxDescriptionLength && (
							<button onClick={toggleDescription} className='text-blue-600 hover:text-blue-800 font-medium ml-1 inline-flex items-center text-xs'>
								{showFullDescription ? "Read Less" : "Read More"}
							</button>
						)}
					</p>
				</div>

				{complaint.imagePaths && complaint.imagePaths.length > 0 && (
					<div className='mb-5'>
						<p className='font-semibold text-gray-800 mb-3 flex items-center text-sm'>
							<ImageIcon className='w-3 h-3 mr-1 text-orange-500' />
							Attached Images:
						</p>
						<div className='grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 max-w-3xl'>
							{complaint.imagePaths.map((path, index) => (
								<div key={index} className='relative w-full h-24 rounded-md overflow-hidden bg-gray-100 border border-gray-200 shadow-sm flex items-center justify-center'>
									<Link href={path} target='_blank' rel='noopener noreferrer'>
										<img src={path} alt={`Complaint Image ${index + 1}`} sizes='(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw' style={{ objectFit: "cover" }} className='transition-transform duration-200 hover:scale-105' />
									</Link>
								</div>
							))}
						</div>
					</div>
				)}
				{complaint.videoPaths && complaint.videoPaths.length > 0 && (
					<div className='mb-5'>
						<p className='font-semibold text-gray-800 mb-3 flex items-center text-sm'>
							<VideoIcon className='w-3 h-3 mr-1 text-orange-500' />
							Attached Video:
						</p>
						<div className='grid gap-3 sm:grid-cols-2 max-w-3xl'>
							{complaint.videoPaths.map((path, index) => (
								<div key={index} className='space-y-1'>
									<video src={path} controls preload='metadata' className='w-full rounded-md border border-gray-200 bg-black shadow-sm' />
									<Link href={path} target='_blank' rel='noopener noreferrer' className='text-xs text-blue-600 hover:underline'>
										Open video in new tab
									</Link>
								</div>
							))}
						</div>
					</div>
				)}
				{complaint.imagePaths && complaint.imagePaths.length === 0 && (
					<div className='mb-5 text-gray-500 flex items-center justify-center py-3 border rounded-md bg-gray-50 text-sm'>
						<XCircle className='w-4 h-4 mr-2' /> No images attached for this complaint.
					</div>
				)}
			</div>

			{/* Work times section */}
			<div className='px-5 pb-5'>
				{complaint.workTimes && complaint.workTimes.endTime !== "null" && (
					<div className='bg-green-50 border border-green-200 rounded-md p-4 mb-4'>
						<div className='text-green-700 font-semibold flex items-center mb-2'>
							<Calendar className='w-4 h-4 mr-2 text-green-500' />
							Work Completed: {complaint.workTimes.user.fullName} ({complaint.workTimes.user.role})
						</div>
						<div className='text-sm text-gray-700 mb-1'>
							<span className='font-medium'>Date:</span> <span>{complaint.workTimes.date}</span>
						</div>
						<div className='text-sm text-gray-700 mb-1'>
							<span className='font-medium'>Start Time:</span> <span>{complaint.workTimes.startTime}</span>
						</div>
						<div className='text-sm text-gray-700 mb-3'>
							<span className='font-medium'>End Time:</span> <span>{complaint.workTimes.endTime}</span>
						</div>

						{/* Show signatures if they exist (new system) */}
						{complaint.workTimes.workerSignatureBase64 && complaint.workTimes.customerSignatureBase64 ? (
							<div className='space-y-4 mt-4'>
								<div className='space-y-2'>
									<p className='text-sm font-medium text-gray-700'>Worker Signature:</p>
									<div className='border border-gray-300 rounded-md overflow-hidden bg-white p-2'>
										<img src={complaint.workTimes.workerSignatureBase64} alt='Worker Signature' className='max-w-full h-24 object-contain' />
									</div>
								</div>
								<div className='space-y-2'>
									<p className='text-sm font-medium text-gray-700'>Customer Signature:</p>
									<div className='border border-gray-300 rounded-md overflow-hidden bg-white p-2'>
										<img src={complaint.workTimes.customerSignatureBase64} alt='Customer Signature' className='max-w-full h-24 object-contain' />
									</div>
								</div>
							</div>
						) : (
							/* Fallback to old initials display */
							<div className='text-sm text-gray-700 mt-3'>
								<span className='font-medium'>Signatures:</span>{" "}
								<span>
									{complaint.workTimes.workerInitials} / {complaint.workTimes.customerInitials}
								</span>
							</div>
						)}
					</div>
				)}

				{!complaint.workTimes && (
					<div className='bg-blue-50 border border-blue-200 rounded-md p-4 mb-4'>
						<form
							onSubmit={async (event) => {
								event.preventDefault();
								setIsWorkTimesLoading(true);
								try {
									const formData = new FormData(event.currentTarget as HTMLFormElement);
									const result = await addStartWorkTime(formData);
									if (result.success) {
										refreshData();
										setIsWorkTimesLoading(false);
										return;
									}
									showAlert(result.message);
								} catch {
									showAlert("Something went wrong. Please try again.");
								}
								setIsWorkTimesLoading(false);
							}}>
							<input type='hidden' name='complaintId' value={complaint.id} />
							<Button type='submit' className='w-full flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold py-2 rounded-md transition' disabled={workBusy}>
								<Calendar className='w-4 h-4' />
								Start Work
								{workBusy && <Loading />}
							</Button>
						</form>
					</div>
				)}

				{complaint.workTimes && complaint.workTimes.startTime && complaint.workTimes.endTime === "null" && (
					<div className='bg-yellow-50 border border-yellow-200 rounded-md p-4 mb-4'>
						<div className='text-yellow-700 font-semibold flex items-center mb-2'>
							<Calendar className='w-4 h-4 mr-2 text-yellow-500' />
							Work In Progress: {complaint.workTimes.user.fullName} ({complaint.workTimes.user.role})
						</div>
						<div className='text-sm text-gray-700 mb-1'>
							<span className='font-medium'>Date:</span> <span>{complaint.workTimes.date}</span>
						</div>
						<div className='text-sm text-gray-700 mb-3'>
							<span className='font-medium'>Start Time:</span> <span>{complaint.workTimes.startTime}</span>
						</div>

						{/* NEW: End Work flow via dialog */}
						<Dialog open={isEndDialogOpen} onOpenChange={setIsEndDialogOpen}>
							<DialogTrigger asChild>
								<Button className='w-full flex items-center justify-center gap-2 bg-yellow-600 hover:bg-yellow-700 text-white font-semibold py-2 rounded-md transition' onClick={() => setIsEndDialogOpen(true)} disabled={workBusy}>
									<Calendar className='w-4 h-4' />
									End Work
									{workBusy && <Loading />}
								</Button>
							</DialogTrigger>

							<DialogContent className='max-w-2xl'>
								<DialogHeader>
									<DialogTitle>Confirm work completion</DialogTitle>
									<DialogDescription className='text-xs'>Please provide signatures from both the worker and customer.</DialogDescription>
								</DialogHeader>

								<div className='space-y-6 mt-4'>
									{/* Worker Signature */}
									<div className='space-y-2'>
										<Label htmlFor='worker-signature'>Worker Signature</Label>
										<div className='border-2 border-gray-300 rounded-md overflow-hidden bg-white'>
											<SignatureCanvas
												ref={workerSignaturePadRef}
												canvasProps={{
													width: 500,
													height: 150,
													className: "block w-full",
												}}
											/>
										</div>
										<Button type='button' variant='outline' size='sm' onClick={() => workerSignaturePadRef.current?.clear()} className='w-full'>
											<RotateCcw className='w-4 h-4 mr-2' />
											Clear Worker Signature
										</Button>
									</div>

									{/* Customer Signature */}
									<div className='space-y-2'>
										<Label htmlFor='customer-signature'>Customer Signature</Label>
										<div className='border-2 border-gray-300 rounded-md overflow-hidden bg-white'>
											<SignatureCanvas
												ref={customerSignaturePadRef}
												canvasProps={{
													width: 500,
													height: 150,
													className: "block w-full",
												}}
											/>
										</div>
										<Button type='button' variant='outline' size='sm' onClick={() => customerSignaturePadRef.current?.clear()} className='w-full'>
											<RotateCcw className='w-4 h-4 mr-2' />
											Clear Customer Signature
										</Button>
									</div>

									{endError && <p className='text-xs text-red-600 border border-red-200 bg-red-50 rounded px-2 py-1'>{endError}</p>}
								</div>

								<DialogFooter className='mt-6'>
									<Button
										variant='outline'
										onClick={() => {
											setIsEndDialogOpen(false);
											setEndError(null);
											workerSignaturePadRef.current?.clear();
											customerSignaturePadRef.current?.clear();
										}}
										disabled={workBusy}>
										Cancel
									</Button>
									<Button className='text-white' onClick={handleConfirmEndWork} disabled={workBusy}>
										{workBusy ? (
											<span className='inline-flex items-center gap-2'>
												<Loading /> Finishing…
											</span>
										) : (
											"Confirm & End Work"
										)}
									</Button>
								</DialogFooter>
							</DialogContent>
						</Dialog>
					</div>
				)}
			</div>

			{/* Inventory Items Used */}
			<div className='px-5 pb-5'>
				<div className='border border-gray-200 rounded-md p-4 bg-gray-50'>
					<h4 className='text-sm font-semibold text-gray-800 mb-3 flex items-center gap-1'>
						<Package className='w-4 h-4 text-teal-600' />
						Inventory Items Used
					</h4>

					{complaint.inventoryUsages && complaint.inventoryUsages.length > 0 ? (
						<div className='space-y-2 mb-3'>
							{complaint.inventoryUsages.map((usage) => (
								<div key={usage.id} className='flex items-start justify-between text-sm bg-white border border-gray-100 rounded p-2'>
									<div>
										<span className='font-medium text-gray-800'>{usage.inventory.itemName}</span>
										{usage.inventory.itemCode && (
											<span className='text-gray-400 text-xs ml-1'>({usage.inventory.itemCode})</span>
										)}
										{usage.notes && <p className='text-xs text-gray-500 mt-0.5'>{usage.notes}</p>}
										<p className='text-xs text-gray-400 mt-0.5'>by {usage.employee.fullName} · {usage.createdAt}</p>
									</div>
									<span className='ml-4 shrink-0 inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-teal-100 text-teal-800'>
										×{formatQty(usage.quantityUsed, usage.inventory.unit)}
									</span>
								</div>
							))}
						</div>
					) : (
						<p className='text-xs text-gray-400 italic mb-3'>No inventory items logged yet.</p>
					)}

					{complaint.currentUser.role === "EMPLOYEE" && complaint.currentUserId && (
						<ComplaintInventoryForm
							complaintId={complaint.id}
							employeeId={complaint.currentUserId}
							stock={complaint.myStock ?? []}
						/>
					)}
				</div>
			</div>

			{/* Past Responses */}
			<div className='p-5 pt-0 border-t border-gray-100 bg-white'>
				<h4 className='text-base font-semibold text-gray-800 mb-3 flex items-center'>
					<MessageSquare className='w-3 h-3 mr-1 text-indigo-500' /> Past Responses ({complaint.responses.length})
				</h4>
				{complaint.responses.length > 0 ? (
					<div className='space-y-3'>
						{complaint.responses.map((response) => {
							if (response.response)
								return (
									<div key={response.id} className='bg-gray-50 p-3 rounded-md border border-gray-200 shadow-sm'>
										<div className='flex items-center justify-between text-xs text-gray-600 mb-1.5'>
											<span className='flex items-center font-medium text-gray-700'>
												<User className='w-3.5 h-3.5 mr-1 text-gray-500' />
												{response.responder.fullName} ({response.responder.role})
											</span>
											<div className='flex items-center gap-2'>
												<span className='text-xs text-gray-500'>{response.createdAt}</span>
												{complaint.currentUser.role === "ADMIN" && (
													<div className='flex gap-1'>
														<Dialog open={editingResponseId === response.id} onOpenChange={(open) => {
															if (open) {
																setEditingResponseId(response.id);
																setEditingResponseText(response.response);
															} else {
																setEditingResponseId(null);
															}
														}}>
															<DialogTrigger asChild>
																<Button variant='ghost' size='sm' className='h-6 px-2 text-xs text-blue-600 hover:text-blue-700'>
																	Edit
																</Button>
															</DialogTrigger>
															<DialogContent className='max-w-2xl'>
																<DialogHeader>
																	<DialogTitle>Edit Response</DialogTitle>
																</DialogHeader>
																<div className='space-y-4'>
																	<div className='space-y-2'>
																		<Label htmlFor='edit-response'>Response Text</Label>
																		<textarea
																			id='edit-response'
																			value={editingResponseText}
																			onChange={(e) => setEditingResponseText(e.target.value)}
																			className='w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500'
																			rows={5}
																		/>
																	</div>
																</div>
																<DialogFooter>
																	<Button
																		variant='outline'
																		onClick={() => {
																			setEditingResponseId(null);
																			setEditingResponseText("");
																		}}
																		disabled={editBusy}>
																		Cancel
																	</Button>
																	<Button
																		onClick={() => handleEditResponse(response.id)}
																		disabled={editBusy}
																		className='text-white'>
																		{editBusy ? "Saving..." : "Save Changes"}
																	</Button>
																</DialogFooter>
															</DialogContent>
														</Dialog>
														<Button
															variant='ghost'
															size='sm'
															className='h-6 px-2 text-xs text-red-600 hover:text-red-700'
															onClick={() => handleDeleteResponse(response.id)}
															disabled={editBusy}>
															Delete
														</Button>
													</div>
												)}
											</div>
										</div>
										<p className='text-gray-700 leading-relaxed text-sm whitespace-pre-wrap'>{response.response}</p>
										<div className='grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 max-w-3xl'>
											{response.imagePaths.map((path, index) => (
												<div key={index} className='relative w-full h-24 rounded-md overflow-hidden bg-gray-100 border border-gray-200 shadow-sm flex items-center justify-center'>
													<Link href={path} target='_blank' rel='noopener noreferrer'>
														<img src={path} alt={`Complaint Image ${index + 1}`} sizes='(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw' style={{ objectFit: "cover" }} className='transition-transform duration-200 hover:scale-105' />
													</Link>
												</div>
											))}
										</div>
									</div>
								);
						})}
					</div>
				) : (
					<div className='text-gray-500 text-center py-3 border rounded-md bg-white text-sm'>No responses yet.</div>
				)}
			</div>

			{/* Response form + PDF */}
			<div className='bg-gray-50 border-t border-gray-100 p-5'>
				<ComplaintResponseForm complaintId={complaint.id} />
				<Button
					className='mt-4 text-sm text-white w-full hover:cursor-pointer'
					disabled={isDownloadingPdf}
					onClick={async () => {
						setIsDownloadingPdf(true);
						try {
							const { base64, fileName } = await generateComplaintPdfById(complaint.id);
							const byteArray = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
							const url = URL.createObjectURL(new Blob([byteArray], { type: "application/pdf" }));
							const a = document.createElement("a");
							a.href = url;
							a.download = fileName;
							a.click();
							setTimeout(() => URL.revokeObjectURL(url), 1000); // revoking immediately can cancel the download
						} catch {
							showAlert("Failed to generate the PDF. Please try again.");
						} finally {
							setIsDownloadingPdf(false);
						}
					}}>
					{isDownloadingPdf ? <Loading /> : <Download className='w-4 h-4 mr-2' />}
					Download PDF
				</Button>
			</div>

			{/* Footer */}
			<div className='p-3 border-t border-gray-100 bg-gray-50 flex items-center justify-between'>
				<p className='text-right text-xs text-gray-500 flex items-center'>
					<Calendar className='w-3.5 h-3.5 mr-1 text-gray-400' />
					Filed: {complaint.createdAt}
				</p>
				{complaint.currentUser.role === "ADMIN" && (
					<AlertDialog>
						<AlertDialogTrigger asChild>
							<Button variant='destructive' size='sm' disabled={workBusy}>
								<XCircle className='w-4 h-4 mr-1' />
								Delete
							</Button>
						</AlertDialogTrigger>
						<AlertDialogContent>
							<AlertDialogHeader>
								<AlertDialogTitle>Delete Complaint?</AlertDialogTitle>
								<AlertDialogDescription>This action cannot be undone. The complaint and all associated data will be permanently deleted.</AlertDialogDescription>
							</AlertDialogHeader>
							<AlertDialogFooter>
								<AlertDialogCancel>Cancel</AlertDialogCancel>
								<AlertDialogAction onClick={handleDeleteComplaint} className='bg-red-600 hover:bg-red-700' disabled={workBusy}>
									{isWorkTimesLoading ? "Deleting..." : "Delete"}
								</AlertDialogAction>
							</AlertDialogFooter>
						</AlertDialogContent>
					</AlertDialog>
				)}
			</div>
		</div>
	);
};

export default ComplaintCard;
