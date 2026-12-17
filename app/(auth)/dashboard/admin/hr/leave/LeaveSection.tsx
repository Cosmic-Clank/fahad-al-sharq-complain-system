"use client";

import React, { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarHeart, CheckCircle, XCircle, Plus, PenLine, Pencil, Trash2, TriangleAlert } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Loading } from "@/components/ui/loading";
import SignaturePad, { type SignaturePadHandle } from "@/components/SignaturePad";
import LeaveDetailsFields, { type LeaveDetailsValue } from "@/app/(auth)/dashboard/components/LeaveDetailsFields";
import DownloadPdfButton from "../components/DownloadPdfButton";
import { exportLeavePdf } from "../hrReportActions";
import { askConfirm, toast } from "@/lib/notify";
import { countLeaveDays, formatLeaveDate, leaveContentChanged, LEAVE_STATUS_LABELS, LEAVE_STATUS_STYLES, LEAVE_TYPE_LABELS, MAX_LEAVE_DAYS } from "@/lib/hr-leave";
import { decideLeave, deleteLeave, recordLeave, updateLeave } from "./actions";

export interface LeaveRow {
	id: number;
	userId: number;
	employeeName: string;
	type: string;
	startDate: string;
	endDate: string;
	days: number;
	reason: string | null;
	status: string;
	signatureRequired: boolean;
	hasEmployeeSignature: boolean;
	hasAdminSignature: boolean;
	createdByAdminName: string | null;
	requestedAt: string;
	decidedAt: string | null;
	decidedByName: string | null;
	decisionNote: string | null;
	/** Version the edit form sends back (ISO timestamp). */
	updatedAt: string;
	/** Set when the type or dates were changed after a signature was given. */
	editedAfterSigning: { at: string; by: string; original: string } | null;
}

interface LeaveSectionProps {
	rows: LeaveRow[];
	/** Show the employee name on each card (central list) linking to `${employeesBase}/{id}/leave`. */
	employeesBase?: string;
	/** When set, shows "Record Leave" for this employee (profile tab). */
	recordFor?: { userId: number; fullName: string; signatureRequired: boolean };
	today: string;
	emptyText?: string;
}

export default function LeaveSection({ rows, employeesBase, recordFor, today, emptyText = "No leave requests." }: LeaveSectionProps) {
	const router = useRouter();
	const [isBusy, setIsBusy] = useState(false);

	// Approve / reject dialog
	const [decision, setDecision] = useState<{ row: LeaveRow; kind: "APPROVED" | "REJECTED" } | null>(null);
	const [note, setNote] = useState("");
	const [adminSigned, setAdminSigned] = useState(false);
	const decidePadRef = useRef<SignaturePadHandle>(null);

	// Record-leave dialog
	const [recordOpen, setRecordOpen] = useState(false);
	const [details, setDetails] = useState<LeaveDetailsValue>({ type: "", startDate: "", endDate: "" });
	const [recordReason, setRecordReason] = useState("");
	const [empSigned, setEmpSigned] = useState(false);
	const [recAdminSigned, setRecAdminSigned] = useState(false);
	const empPadRef = useRef<SignaturePadHandle>(null);
	const recAdminPadRef = useRef<SignaturePadHandle>(null);

	// Edit dialog
	const [editing, setEditing] = useState<LeaveRow | null>(null);
	const [editDetails, setEditDetails] = useState<LeaveDetailsValue>({ type: "", startDate: "", endDate: "" });
	const [editReason, setEditReason] = useState("");
	const [editNote, setEditNote] = useState("");
	const [editStatus, setEditStatus] = useState("");
	const [editAdminSigned, setEditAdminSigned] = useState(false);
	const editPadRef = useRef<SignaturePadHandle>(null);

	const openEdit = (row: LeaveRow) => {
		setEditing(row);
		setEditDetails({ type: row.type, startDate: row.startDate, endDate: row.endDate });
		setEditReason(row.reason ?? "");
		setEditNote(row.decisionNote ?? "");
		setEditStatus(row.status);
		setEditAdminSigned(false);
	};

	const editDays = countLeaveDays(editDetails.startDate, editDetails.endDate);
	// Moving a request to Approved needs the admin's signature when it requires one and none is stored yet
	const editNeedsAdminSig = !!editing && editing.status !== "APPROVED" && editStatus === "APPROVED" && editing.signatureRequired && !editing.hasAdminSignature;
	const editContentChanged = !!editing && leaveContentChanged(editing, { ...editDetails, days: editDays });
	const editIsSigned = !!editing && (editing.hasEmployeeSignature || editing.hasAdminSignature);
	const editChanged =
		!!editing && (editContentChanged || editReason.trim() !== (editing.reason ?? "") || editNote.trim() !== (editing.decisionNote ?? "") || editStatus !== editing.status);
	const editMissing = !editing
		? null
		: !editDetails.type
			? "Choose the type of leave"
			: !editDetails.startDate || !editDetails.endDate
				? "Choose the dates"
				: editDays === 0 || editDays > MAX_LEAVE_DAYS
					? "Check the dates"
					: !editChanged
						? "Nothing changed yet"
						: editNeedsAdminSig && !editAdminSigned
							? "Your signature is required to approve this leave."
							: null;

	const submitEdit = async () => {
		if (!editing || editMissing) return;
		setIsBusy(true);
		try {
			const fd = new FormData();
			fd.append("leaveId", String(editing.id));
			fd.append("updatedAt", editing.updatedAt);
			fd.append("type", editDetails.type);
			fd.append("startDate", editDetails.startDate);
			fd.append("endDate", editDetails.endDate);
			fd.append("reason", editReason);
			fd.append("note", editNote);
			fd.append("status", editStatus);
			if (editNeedsAdminSig && editPadRef.current) fd.append("adminSignature", editPadRef.current.toDataURL());
			const result = await updateLeave(fd);
			if (result.success) {
				toast.success(result.message);
				setEditing(null);
				router.refresh();
			} else {
				toast.error(result.message);
			}
		} catch (error) {
			console.error("Action failed:", error);
			toast.error("Something went wrong. Please try again.");
		} finally {
			setIsBusy(false);
		}
	};

	const removeLeave = async (row: LeaveRow) => {
		const message =
			row.status === "APPROVED"
				? "Delete this approved leave? The days will stop showing as leave on the attendance sheet and in the reports, and any signatures on it are removed. This cannot be undone."
				: "Delete this leave request? Any signatures on it are removed. This cannot be undone.";
		if (!askConfirm(message)) return;
		setIsBusy(true);
		try {
			const result = await deleteLeave(row.id);
			if (result.success) {
				toast.success(result.message);
				router.refresh();
			} else {
				toast.error(result.message);
			}
		} catch (error) {
			console.error("Action failed:", error);
			toast.error("Something went wrong. Please try again.");
		} finally {
			setIsBusy(false);
		}
	};

	const openDecision = (row: LeaveRow, kind: "APPROVED" | "REJECTED") => {
		setDecision({ row, kind });
		setNote("");
		setAdminSigned(false);
	};

	const needsAdminSig = decision?.kind === "APPROVED" && decision.row.signatureRequired;

	const submitDecision = async () => {
		if (!decision) return;
		if (needsAdminSig && (!decidePadRef.current || decidePadRef.current.isEmpty())) {
			toast.error("Your signature is required to approve this leave.");
			return;
		}
		setIsBusy(true);
		try {
			const fd = new FormData();
			fd.append("leaveId", String(decision.row.id));
			fd.append("decision", decision.kind);
			fd.append("note", note);
			if (needsAdminSig && decidePadRef.current) fd.append("adminSignature", decidePadRef.current.toDataURL());
			const result = await decideLeave(fd);
			if (result.success) {
				toast.success(result.message);
				setDecision(null);
				router.refresh();
			} else {
				toast.error(result.message);
			}
		} catch (error) {
			console.error("Action failed:", error);
			toast.error("Something went wrong. Please try again.");
		} finally {
			setIsBusy(false);
		}
	};

	const recordDays = countLeaveDays(details.startDate, details.endDate);
	const recordMissing = !details.type
		? "Choose the type of leave"
		: !details.startDate || !details.endDate
			? "Choose the dates"
			: recordDays === 0 || recordDays > MAX_LEAVE_DAYS
				? "Check the dates"
				: recordFor?.signatureRequired && (!empSigned || !recAdminSigned)
					? "Both signatures are required"
					: null;

	const submitRecord = async () => {
		if (!recordFor || recordMissing) return;
		if (recordFor.signatureRequired && (empPadRef.current?.isEmpty() !== false || recAdminPadRef.current?.isEmpty() !== false)) {
			toast.error("Both signatures are required.");
			return;
		}
		setIsBusy(true);
		try {
			const fd = new FormData();
			fd.append("userId", String(recordFor.userId));
			fd.append("type", details.type);
			fd.append("startDate", details.startDate);
			fd.append("endDate", details.endDate);
			fd.append("reason", recordReason);
			if (recordFor.signatureRequired) {
				fd.append("employeeSignature", empPadRef.current?.toDataURL() ?? "");
				fd.append("adminSignature", recAdminPadRef.current?.toDataURL() ?? "");
			}
			const result = await recordLeave(fd);
			if (result.success) {
				toast.success(result.message);
				setRecordOpen(false);
				setDetails({ type: "", startDate: "", endDate: "" });
				setRecordReason("");
				setEmpSigned(false);
				setRecAdminSigned(false);
				router.refresh();
			} else {
				toast.error(result.message);
			}
		} catch (error) {
			console.error("Action failed:", error);
			toast.error("Something went wrong. Please try again.");
		} finally {
			setIsBusy(false);
		}
	};

	return (
		<div className='space-y-4'>
			{recordFor && (
				<div className='flex items-center justify-between flex-wrap gap-3'>
					<div>
						<h2 className='text-lg font-semibold flex items-center gap-2'>
							<CalendarHeart className='w-5 h-5 text-primary' /> Leave
						</h2>
						<p className='text-sm text-gray-500'>
							{recordFor.signatureRequired ? "Signatures required: 2+ years of service or no joining date set." : "No signature required (under 2 years of service)."}
						</p>
					</div>
					<Button
						size='sm'
						onClick={() => {
							setEmpSigned(false);
							setRecAdminSigned(false);
							setRecordOpen(true);
						}}>
						<Plus className='w-4 h-4 mr-1' /> Record Leave
					</Button>
				</div>
			)}

			{rows.length === 0 ? (
				<Card className='p-8 text-center text-gray-500 text-sm'>{emptyText}</Card>
			) : (
				<div className='space-y-3'>
					{rows.map((r) => (
						<Card key={r.id} className='p-4'>
							<div className='flex items-start justify-between flex-wrap gap-3'>
								<div className='space-y-1 text-sm'>
									<div className='flex items-center gap-2 flex-wrap'>
										<span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-semibold ${LEAVE_STATUS_STYLES[r.status] ?? ""}`}>{LEAVE_STATUS_LABELS[r.status] ?? r.status}</span>
										<span className='text-xs text-gray-400'>#{r.id}</span>
										{employeesBase && (
											<Link href={`${employeesBase}/${r.userId}/leave`} className='font-medium text-primary hover:underline'>
												{r.employeeName}
											</Link>
										)}
									</div>
									<p className='font-semibold'>
										{r.days} day{r.days === 1 ? "" : "s"} of {LEAVE_TYPE_LABELS[r.type] ?? r.type}
									</p>
									<p className='text-gray-600'>
										{formatLeaveDate(r.startDate)} → {formatLeaveDate(r.endDate)}
									</p>
									{r.reason && (
										<p className='text-gray-600'>
											<span className='font-medium'>Reason:</span> {r.reason}
										</p>
									)}
									<div className='text-xs text-gray-500 space-x-3'>
										<span>{r.createdByAdminName ? `Recorded by ${r.createdByAdminName}` : `Requested ${r.requestedAt}`}</span>
										{r.decidedAt && r.decidedByName && r.status !== "CANCELLED" && (
											<span>
												{r.status === "APPROVED" ? "Approved" : "Rejected"} by {r.decidedByName} · {r.decidedAt}
											</span>
										)}
									</div>
									{r.signatureRequired ? (
										<div className='text-xs space-x-3'>
											<span className={r.hasEmployeeSignature ? "text-green-600" : "text-amber-600"}>{r.hasEmployeeSignature ? "✓ Employee signed" : "Employee signature missing"}</span>
											{r.status === "APPROVED" && <span className={r.hasAdminSignature ? "text-green-600" : "text-amber-600"}>{r.hasAdminSignature ? "✓ Admin signed" : "Admin signature missing"}</span>}
										</div>
									) : (
										<p className='text-xs text-gray-400'>No signature required (under 2 years of service)</p>
									)}
									{r.decisionNote && (
										<p className='text-gray-700'>
											<span className='font-medium'>Note:</span> {r.decisionNote}
										</p>
									)}
									{r.editedAfterSigning && (
										<p className='text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md p-2 flex items-start gap-1.5'>
											<TriangleAlert className='w-3.5 h-3.5 shrink-0 mt-0.5' />
											<span>
												Edited after signing by {r.editedAfterSigning.by} · {r.editedAfterSigning.at}. The signature was given for: {r.editedAfterSigning.original}
											</span>
										</p>
									)}
								</div>
								<div className='flex items-center gap-2 flex-wrap'>
									{r.status === "PENDING" && (
										<>
											<Button size='sm' onClick={() => openDecision(r, "APPROVED")} disabled={isBusy}>
												<CheckCircle className='w-4 h-4 mr-1' /> Approve
											</Button>
											<Button size='sm' variant='outline' className='text-red-600' onClick={() => openDecision(r, "REJECTED")} disabled={isBusy}>
												<XCircle className='w-4 h-4 mr-1' /> Reject
											</Button>
										</>
									)}
									{r.status === "APPROVED" && <DownloadPdfButton getPdf={() => exportLeavePdf(r.id)} label='Leave Form PDF' />}
									<Button size='sm' variant='outline' onClick={() => openEdit(r)} disabled={isBusy}>
										<Pencil className='w-4 h-4 mr-1' /> Edit
									</Button>
									<Button size='sm' variant='outline' className='text-red-600' onClick={() => removeLeave(r)} disabled={isBusy}>
										<Trash2 className='w-4 h-4 mr-1' /> Delete
									</Button>
								</div>
							</div>
						</Card>
					))}
				</div>
			)}

			{/* Approve / reject */}
			<Dialog open={!!decision} onOpenChange={(open) => !open && setDecision(null)}>
				<DialogContent className='max-w-lg'>
					<DialogHeader>
						<DialogTitle>{decision?.kind === "APPROVED" ? "Approve leave" : "Reject leave"}</DialogTitle>
						<DialogDescription>
							{decision && `${decision.row.employeeName}: ${decision.row.days} day(s) of ${LEAVE_TYPE_LABELS[decision.row.type]}, ${formatLeaveDate(decision.row.startDate)} → ${formatLeaveDate(decision.row.endDate)}`}
						</DialogDescription>
					</DialogHeader>
					<div className='space-y-4 py-2'>
						{needsAdminSig && (
							<>
								<p className='text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-md p-2 flex items-center gap-2'>
									<PenLine className='w-4 h-4 shrink-0' /> This employee has 2+ years of service (or no joining date), so your signature is required.
								</p>
								<SignaturePad ref={decidePadRef} label='Admin signature' onEmptyChange={(empty) => setAdminSigned(!empty)} disabled={isBusy} />
							</>
						)}
						<div className='space-y-1'>
							<Label htmlFor='leave-note'>{decision?.kind === "REJECTED" ? "Reason for rejection (shown to the employee)" : "Note (optional)"}</Label>
							<Textarea id='leave-note' value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={500} disabled={isBusy} />
						</div>
					</div>
					<DialogFooter>
						<Button variant='outline' onClick={() => setDecision(null)} disabled={isBusy}>
							Cancel
						</Button>
						<Button onClick={submitDecision} disabled={isBusy || (needsAdminSig && !adminSigned)} className={decision?.kind === "REJECTED" ? "bg-red-600 hover:bg-red-700" : ""}>
							{isBusy ? <Loading /> : decision?.kind === "APPROVED" ? "Approve" : "Reject"}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>

			{/* Edit a leave request */}
			<Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
				<DialogContent className='max-w-xl max-h-[90vh] overflow-y-auto'>
					<DialogHeader>
						<DialogTitle>Edit leave request #{editing?.id}</DialogTitle>
						<DialogDescription>{editing && `${editing.employeeName} - ${LEAVE_STATUS_LABELS[editing.status] ?? editing.status}. Days are counted again from the dates.`}</DialogDescription>
					</DialogHeader>
					{editing && (
						<div className='space-y-4 py-2'>
							<LeaveDetailsFields value={editDetails} onChange={setEditDetails} today={today} allowPast disabled={isBusy} />
							{editIsSigned && editContentChanged && (
								<p className='text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-md p-2 flex items-start gap-2'>
									<TriangleAlert className='w-4 h-4 shrink-0 mt-0.5' />
									<span>
										This request is signed. The signature stays on record, but it was given for the old type and dates, so the request will be marked &quot;Edited after signing&quot; and the Leave Form PDF will say so.
									</span>
								</p>
							)}
							<div className='space-y-1'>
								<Label htmlFor='edit-reason'>Reason (optional)</Label>
								<Textarea id='edit-reason' value={editReason} onChange={(e) => setEditReason(e.target.value)} rows={2} maxLength={500} disabled={isBusy} />
							</div>
							<div className='space-y-1'>
								<Label htmlFor='edit-note'>Admin note (optional)</Label>
								<Textarea id='edit-note' value={editNote} onChange={(e) => setEditNote(e.target.value)} rows={2} maxLength={500} disabled={isBusy} />
							</div>
							{editing.status === "PENDING" ? (
								<p className='text-xs text-gray-500'>This request is still waiting: use the Approve / Reject buttons to decide it.</p>
							) : (
								<div className='space-y-1'>
									<Label>Status</Label>
									<Select value={editStatus} onValueChange={setEditStatus} disabled={isBusy}>
										<SelectTrigger>
											<SelectValue />
										</SelectTrigger>
										<SelectContent>
											<SelectItem value='APPROVED'>Approved</SelectItem>
											<SelectItem value='REJECTED'>Rejected</SelectItem>
											<SelectItem value='CANCELLED'>Cancelled</SelectItem>
										</SelectContent>
									</Select>
								</div>
							)}
							{editNeedsAdminSig && (
								<>
									<p className='text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-md p-2 flex items-center gap-2'>
										<PenLine className='w-4 h-4 shrink-0' /> Approving a request that needs a signature: please sign below.
									</p>
									<SignaturePad ref={editPadRef} label='Admin signature' onEmptyChange={(empty) => setEditAdminSigned(!empty)} disabled={isBusy} />
								</>
							)}
						</div>
					)}
					<DialogFooter>
						<Button variant='outline' onClick={() => setEditing(null)} disabled={isBusy}>
							Cancel
						</Button>
						<Button onClick={submitEdit} disabled={isBusy || !!editMissing}>
							{isBusy ? <Loading /> : (editMissing ?? "Save changes")}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>

			{/* Record leave on the employee's behalf */}
			{recordFor && (
				<Dialog open={recordOpen} onOpenChange={setRecordOpen}>
					<DialogContent className='max-w-xl max-h-[90vh] overflow-y-auto'>
						<DialogHeader>
							<DialogTitle>Record leave for {recordFor.fullName}</DialogTitle>
							<DialogDescription>For staff who don&apos;t use the app. It is approved immediately{recordFor.signatureRequired ? ", and the employee signs on this screen, then you sign." : "."}</DialogDescription>
						</DialogHeader>
						<div className='space-y-4 py-2'>
							<LeaveDetailsFields value={details} onChange={setDetails} today={today} allowPast disabled={isBusy} />
							<div className='space-y-1'>
								<Label htmlFor='record-reason'>Reason (optional)</Label>
								<Textarea id='record-reason' value={recordReason} onChange={(e) => setRecordReason(e.target.value)} rows={2} maxLength={500} disabled={isBusy} />
							</div>
							{recordFor.signatureRequired && (
								<>
									<SignaturePad ref={empPadRef} label={`Employee signature (${recordFor.fullName})`} onEmptyChange={(empty) => setEmpSigned(!empty)} disabled={isBusy} />
									<SignaturePad ref={recAdminPadRef} label='Admin signature' onEmptyChange={(empty) => setRecAdminSigned(!empty)} disabled={isBusy} />
								</>
							)}
						</div>
						<DialogFooter>
							<Button variant='outline' onClick={() => setRecordOpen(false)} disabled={isBusy}>
								Cancel
							</Button>
							<Button onClick={submitRecord} disabled={isBusy || !!recordMissing}>
								{isBusy ? <Loading /> : recordMissing ?? "Record & Approve"}
							</Button>
						</DialogFooter>
					</DialogContent>
				</Dialog>
			)}
		</div>
	);
}
