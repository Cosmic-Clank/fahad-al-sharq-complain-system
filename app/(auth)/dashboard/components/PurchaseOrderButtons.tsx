"use client";

import * as React from "react";
import Link from "next/link";
import { useNavRouter } from "@/lib/use-nav-router";
import { Ban, CheckCircle2, Lock, Pencil, Send, Trash2 } from "lucide-react";
import { toast } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { PendingButton } from "@/components/ui/pending-button";
import { usePendingAction } from "@/lib/use-pending-action";
import { Textarea } from "@/components/ui/textarea";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import DownloadPdfButton from "@/app/(auth)/dashboard/admin/hr/components/DownloadPdfButton";
import { ADMIN_ONLY_EDIT_STATUSES, canEditPurchaseOrder, type PurchaseOrderStatus } from "@/lib/purchase-orders";
import { inventoryBasePath } from "@/lib/inventory-paths";
import { cancelPurchaseOrder, closePurchaseOrder, deletePurchaseOrder, markPurchaseOrderOrdered } from "./purchase-order-actions";
import { exportPurchaseOrderPdf } from "./purchase-order-pdf-actions";

type ActionResult = { success: boolean; message: string };

/** Buttons at the top of an order: PDF, edit, and the status changes allowed in its current status. */
export default function PurchaseOrderButtons({ id, number, status, role }: { id: number; number: string; status: PurchaseOrderStatus; role: "admin" | "inventory_manager" }) {
	const router = useNavRouter();
	const base = `${inventoryBasePath(role)}/purchase-orders`;

	/** true when the server accepted it (a dialog only closes then; on failure it stays as it was) */
	const run = async (action: () => Promise<ActionResult>, after?: () => void): Promise<boolean> => {
		const result = await action();
		if (result.success) {
			toast.success(result.message);
			if (after) after();
			else router.refresh();
			return true;
		}
		toast.error(result.message);
		return false;
	};

	return (
		<div className='flex flex-wrap gap-2'>
			<DownloadPdfButton getPdf={exportPurchaseOrderPdf.bind(null, id)} label='Download PDF' />
			{(canEditPurchaseOrder(status) || (role === "admin" && ADMIN_ONLY_EDIT_STATUSES.includes(status))) && (
				<Button asChild size='sm' variant='outline' className='gap-1'>
					<Link href={`${base}/${id}/edit`}>
						<Pencil className='h-3.5 w-3.5' />
						Edit
					</Link>
				</Button>
			)}
			{status === "DRAFT" && (
				<ConfirmButton
					label='Mark as Ordered'
					icon={<Send className='h-3.5 w-3.5' />}
					variant='default'
					title={`Mark ${number} as ordered?`}
					description='Do this once you have sent the order to the supplier. Deliveries can then be received against it. You can still edit it until something is delivered.'
					confirmLabel='Mark as Ordered'
					onConfirm={() => run(() => markPurchaseOrderOrdered(id))}
				/>
			)}
			{status === "PARTIALLY_RECEIVED" && (
				<ConfirmButton
					label='Close Order'
					icon={<Lock className='h-3.5 w-3.5' />}
					title={`Close ${number}?`}
					description='Use this when the rest of the order is not coming. What was delivered stays in stock; nothing more can be received on this order.'
					confirmLabel='Close Order'
					withReason
					onConfirm={(reason) => run(() => closePurchaseOrder(id, reason))}
				/>
			)}
			{(status === "DRAFT" || status === "ORDERED") && (
				<ConfirmButton
					label='Cancel Order'
					icon={<Ban className='h-3.5 w-3.5' />}
					title={`Cancel ${number}?`}
					description='The order stays in the list as cancelled. Nothing can be received on it afterwards.'
					confirmLabel='Cancel Order'
					withReason
					destructive
					onConfirm={(reason) => run(() => cancelPurchaseOrder(id, reason))}
				/>
			)}
			{status === "DRAFT" && (
				<ConfirmButton
					label='Delete Draft'
					icon={<Trash2 className='h-3.5 w-3.5' />}
					title={`Delete ${number}?`}
					description='The draft is removed completely. This cannot be undone.'
					confirmLabel='Delete'
					destructive
					onConfirm={() =>
						run(
							() => deletePurchaseOrder(id),
							() => {
								router.push(base);
								router.refresh();
							}
						)
					}
				/>
			)}
			{status === "RECEIVED" && (
				<span className='inline-flex items-center gap-1 text-sm text-green-700'>
					<CheckCircle2 className='h-4 w-4' /> Fully delivered
				</span>
			)}
		</div>
	);
}

function ConfirmButton({
	label,
	icon,
	title,
	description,
	confirmLabel,
	onConfirm,
	withReason = false,
	destructive = false,
	variant = "outline",
}: {
	label: string;
	icon: React.ReactNode;
	title: string;
	description: string;
	confirmLabel: string;
	onConfirm: (reason?: string) => Promise<boolean>;
	withReason?: boolean;
	destructive?: boolean;
	variant?: "default" | "outline";
}) {
	const [open, setOpen] = React.useState(false);
	const [reason, setReason] = React.useState("");
	const action = usePendingAction();
	const busy = action.pending;

	const confirm = async (e: React.MouseEvent) => {
		e.preventDefault(); // keep the dialog open while working
		const ok = await action.run(() => onConfirm(withReason ? reason : undefined));
		if (ok) {
			setOpen(false);
			setReason("");
		}
	};

	return (
		<AlertDialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
			<AlertDialogTrigger asChild>
				<PendingButton size='sm' variant={variant} className={destructive ? "gap-1 text-red-600 hover:text-red-700" : "gap-1"} pending={busy}>
					{icon}
					{label}
				</PendingButton>
			</AlertDialogTrigger>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>{title}</AlertDialogTitle>
					<AlertDialogDescription>{description}</AlertDialogDescription>
				</AlertDialogHeader>
				{withReason && <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} placeholder='Reason (optional)' disabled={busy} />}
				<AlertDialogFooter className='gap-2'>
					<AlertDialogCancel disabled={busy}>Back</AlertDialogCancel>
					<AlertDialogAction asChild>
						<PendingButton onClick={confirm} pending={busy} className={destructive ? "bg-red-600 hover:bg-red-700" : undefined}>
							{confirmLabel}
						</PendingButton>
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}
