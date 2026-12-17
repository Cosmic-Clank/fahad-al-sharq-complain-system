"use client";

import React, { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil, PenLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Loading } from "@/components/ui/loading";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import SignaturePad, { type SignaturePadHandle } from "@/components/SignaturePad";
import LeaveDetailsFields, { type LeaveDetailsValue } from "@/app/(auth)/dashboard/components/LeaveDetailsFields";
import { toast } from "@/lib/notify";
import { countLeaveDays, leaveContentChanged, validateLeaveRange } from "@/lib/hr-leave";
import { translateMessage } from "@/lib/messages-ar";
import { useLanguage } from "@/hooks/use-language";
import { updateMyLeave } from "../actions";

interface EditLeaveButtonProps {
	leave: { id: number; type: string; startDate: string; endDate: string; reason: string | null; signatureRequired: boolean; updatedAt: string };
	today: string;
}

/** Lets an employee change their own request while it is still waiting for approval. */
export default function EditLeaveButton({ leave, today }: EditLeaveButtonProps) {
	const router = useRouter();
	const language = useLanguage();
	const [open, setOpen] = useState(false);
	const [details, setDetails] = useState<LeaveDetailsValue>({ type: leave.type, startDate: leave.startDate, endDate: leave.endDate });
	const [reason, setReason] = useState(leave.reason ?? "");
	const [signed, setSigned] = useState(false);
	const [isSaving, setIsSaving] = useState(false);
	const padRef = useRef<SignaturePadHandle>(null);

	const days = countLeaveDays(details.startDate, details.endDate);
	const contentChanged = leaveContentChanged(leave, { ...details, days });
	const needsSignature = leave.signatureRequired && contentChanged;
	// Dates that did not change are not re-checked (a waiting request may already have started)
	const rangeError = contentChanged && details.type && details.startDate && details.endDate ? validateLeaveRange(details.type, details.startDate, details.endDate, today) : null;
	const changed = contentChanged || reason.trim() !== (leave.reason ?? "");
	const missing = !details.type
		? "Choose the type of leave"
		: !details.startDate || !details.endDate
			? "Choose the dates"
			: rangeError
				? rangeError
				: !changed
					? "Nothing changed yet"
					: needsSignature && !signed
						? "Sign in the box above"
						: null;

	const openDialog = () => {
		setDetails({ type: leave.type, startDate: leave.startDate, endDate: leave.endDate });
		setReason(leave.reason ?? "");
		setSigned(false);
		setOpen(true);
	};

	const handleSave = async () => {
		if (missing) return;
		setIsSaving(true);
		try {
			const fd = new FormData();
			fd.append("leaveId", String(leave.id));
			fd.append("updatedAt", leave.updatedAt);
			fd.append("type", details.type);
			fd.append("startDate", details.startDate);
			fd.append("endDate", details.endDate);
			fd.append("reason", reason);
			if (needsSignature && padRef.current && !padRef.current.isEmpty()) fd.append("employeeSignature", padRef.current.toDataURL());
			const result = await updateMyLeave(fd);
			if (result.success) {
				toast.success(result.message);
				setOpen(false);
				router.refresh();
			} else {
				toast.error(result.message);
			}
		} catch (error) {
			console.error("Action failed:", error);
			toast.error("Something went wrong. Please try again.");
		} finally {
			setIsSaving(false);
		}
	};

	return (
		<>
			<Button type='button' variant='outline' size='sm' onClick={openDialog}>
				<Pencil className='w-4 h-4 mr-1' /> Edit request
			</Button>
			<Dialog open={open} onOpenChange={setOpen}>
				<DialogContent className='max-w-xl max-h-[90vh] overflow-y-auto'>
					<DialogHeader>
						<DialogTitle>Edit your leave request</DialogTitle>
						<DialogDescription>You can change it while it is waiting for approval.</DialogDescription>
					</DialogHeader>
					<div className='space-y-4 py-2'>
						<LeaveDetailsFields value={details} onChange={setDetails} today={today} disabled={isSaving} />
						<div className='space-y-1'>
							<Label htmlFor={`edit-leave-reason-${leave.id}`}>Reason (optional)</Label>
							<Textarea id={`edit-leave-reason-${leave.id}`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={2} disabled={isSaving} />
						</div>
						{needsSignature && (
							<div className='space-y-2'>
								<p className='text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-md p-2 flex items-center gap-2'>
									<PenLine className='w-4 h-4 shrink-0' /> You changed the type or the days, so please sign again.
								</p>
								<SignaturePad ref={padRef} label='Employee signature' onEmptyChange={(empty) => setSigned(!empty)} disabled={isSaving} />
							</div>
						)}
						{rangeError && (
							<p translate='no' className='notranslate text-sm text-red-600'>
								{translateMessage(rangeError, language)}
							</p>
						)}
					</div>
					<DialogFooter>
						<Button variant='outline' onClick={() => setOpen(false)} disabled={isSaving}>
							Cancel
						</Button>
						<Button type='button' translate='no' className='notranslate' onClick={handleSave} disabled={!!missing || isSaving}>
							{isSaving ? <Loading /> : missing ? translateMessage(missing, language) : "Save changes"}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
}
