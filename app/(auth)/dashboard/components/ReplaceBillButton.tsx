"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, FileText, Receipt, Upload } from "lucide-react";
import { toast } from "@/lib/notify";
import { translateMessage } from "@/lib/messages-ar";
import { usePendingAction } from "@/lib/use-pending-action";
import { Button } from "@/components/ui/button";
import { PendingButton } from "@/components/ui/pending-button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { BILL_MESSAGES, BILL_TYPES, MAX_BILL_BYTES } from "@/lib/inventory-bill-rules";
import { WAREHOUSE_EDIT_MESSAGES } from "@/lib/warehouse-edit";
import { shrinkImageIfLarge } from "@/lib/shrink-image";
import { replaceRestockBill } from "./warehouse-edit-actions";

export interface ReplaceBillTarget {
	/** "restock" = one restock row; "delivery" = every line of a delivery on a purchase order (they share one bill) */
	scope: "restock" | "delivery";
	/** the restock, or any line of the delivery */
	id: number;
	/** what the bill is for, shown in the dialog, e.g. the item name or "PO-0012, delivery of 2026-12-18" */
	label: string;
	hasBill: boolean;
	billUrl: string | null;
	/** scope "restock": live restocks (this one included) sharing the bill file, i.e. restocked together on one invoice; all get the new file */
	sharedCount?: number;
}

/**
 * Small "Replace bill" (or "Attach bill" when there is none) button with a focused dialog: the current bill and a file picker.
 * Admins only; the server refuses everyone else. Nothing but the bill changes.
 */
export default function ReplaceBillButton({ target }: { target: ReplaceBillTarget }) {
	const [open, setOpen] = useState(false);
	return (
		<>
			<Button type='button' size='sm' variant='outline' className='h-7 gap-1 px-2 text-xs whitespace-nowrap' onClick={() => setOpen(true)} data-testid='replace-bill'>
				<Upload className='h-3 w-3' />
				{target.hasBill ? "Replace bill" : "Attach bill"}
			</Button>
			{open && <ReplaceBillDialog target={target} open={open} onOpenChange={setOpen} />}
		</>
	);
}

function ReplaceBillDialog({ target, open, onOpenChange }: { target: ReplaceBillTarget; open: boolean; onOpenChange: (open: boolean) => void }) {
	const router = useRouter();
	const action = usePendingAction();
	const [bill, setBill] = useState<File | null>(null);
	const [billError, setBillError] = useState<string | null>(null);
	const [preparing, setPreparing] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const busy = action.pending;
	const inputId = `replace-bill-${target.scope}-${target.id}`;

	// Same checks as the restock form: a large photo is shrunk first, then type and size must fit
	const onBillChange = async (file: File | undefined) => {
		setBillError(null);
		setError(null);
		if (!file) return setBill(null);
		setPreparing(true);
		try {
			const prepared = await shrinkImageIfLarge(file);
			if (!BILL_TYPES[prepared.type] || prepared.size > MAX_BILL_BYTES) {
				setBill(null);
				setBillError(BILL_MESSAGES.invalidBill);
				return;
			}
			setBill(prepared);
		} finally {
			setPreparing(false);
		}
	};

	const save = () =>
		action.run(async () => {
			if (!bill) {
				setError(translateMessage(WAREHOUSE_EDIT_MESSAGES.billFileRequired));
				return;
			}
			setError(null);
			const formData = new FormData();
			formData.append("id", String(target.id));
			formData.append("scope", target.scope);
			formData.append("bill", bill);
			const result = await replaceRestockBill(formData);
			if (result.success) {
				toast.success(result.message);
				onOpenChange(false);
				router.refresh();
			} else {
				setError(translateMessage(result.message));
				toast.error(result.message);
			}
		});

	return (
		<Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
			<DialogContent className='sm:max-w-md'>
				<DialogHeader>
					<DialogTitle className='flex items-center gap-2'>
						<Receipt className='h-5 w-5' />
						{target.hasBill ? "Replace bill" : "Attach bill"}
					</DialogTitle>
					<DialogDescription>
						<strong>{target.label}</strong>
						{target.scope === "delivery"
							? ": the new file becomes the bill of every item in this delivery. "
							: (target.sharedCount ?? 1) > 1
								? `: this bill belongs to one invoice of ${target.sharedCount} items restocked together. The new file becomes the bill of all ${target.sharedCount} of them. `
								: ": "}
						Only the bill changes; quantities, costs and stock stay as they are.
					</DialogDescription>
				</DialogHeader>

				<div className='space-y-3'>
					<div className='rounded-md border bg-gray-50 px-3 py-2 text-sm'>
						{target.hasBill ? (
							<>
								<span className='text-gray-600'>Current bill: </span>
								{target.billUrl ? (
									<a href={target.billUrl} target='_blank' rel='noopener noreferrer' className='inline-flex items-center gap-1 text-primary hover:underline'>
										View <ExternalLink className='h-3 w-3' />
									</a>
								) : (
									<span className='text-gray-500'>on file (link unavailable)</span>
								)}
								<span className='block text-xs text-gray-500'>It is removed once the new one is saved.</span>
							</>
						) : (
							<span className='text-gray-600'>No bill is on file yet.</span>
						)}
					</div>

					<div className='space-y-1'>
						<label htmlFor={inputId} className='text-sm font-medium'>
							New bill <span className='text-red-500'>*</span>
						</label>
						<Input id={inputId} type='file' accept='image/jpeg,image/png,application/pdf' onChange={(e) => onBillChange(e.target.files?.[0])} disabled={busy} className='cursor-pointer' />
						<p className='text-xs text-gray-500'>A photo (JPEG/PNG) or a PDF, max 4.5 MB. Large photos are made smaller automatically.</p>
						{bill && (
							<p className='text-xs text-green-700 flex items-center gap-1'>
								<FileText className='h-3.5 w-3.5' /> {bill.name} ({(bill.size / 1024 / 1024).toFixed(2)} MB)
							</p>
						)}
						{billError && <p className='text-xs text-red-600'>{translateMessage(billError)}</p>}
					</div>

					{error && <p className='rounded border border-red-200 bg-red-50 p-3 text-sm text-red-600'>{error}</p>}
				</div>

				<DialogFooter>
					<Button type='button' variant='outline' onClick={() => onOpenChange(false)} disabled={busy}>
						Cancel
					</Button>
					<PendingButton type='button' onClick={save} pending={busy} disabled={!bill || !!billError || preparing} pendingText='Saving...'>
						<Upload />
						{target.hasBill ? "Replace bill" : "Attach bill"}
					</PendingButton>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
