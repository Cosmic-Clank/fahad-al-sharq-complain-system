"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle, Undo2, XCircle } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/lib/notify";
import { formatQty, isValidQtyForUnit, qtyStep, QTY_EPSILON } from "@/lib/inventory-units";
import { formatDubaiDateTime } from "@/lib/dubai-time";
import { MAX_RETURN_NOTE_LENGTH, RETURN_STATUS_LABEL, RETURN_STATUS_STYLE, type ReturnStatus } from "@/lib/inventory-return";
import { cancelInventoryReturn, confirmInventoryReturn, rejectInventoryReturn } from "./inventory-return-actions";

export interface ReturnCardData {
	id: number;
	status: string;
	reason: string | null;
	decisionNote: string | null;
	createdAt: Date | string;
	decidedAt: Date | string | null;
	employee?: { fullName: string; username: string } | null;
	decidedBy: { fullName: string } | null;
	recordedBy: { fullName: string } | null;
	items: { id: number; inventoryId: number; quantity: number; quantityReceived: number | null; inventory: { itemName: string; itemCode: string | null; unit: string } }[];
}

/**
 * One return. `viewer="warehouse"` (admin / inventory manager): a pending return can be confirmed — optionally
 * accepting less than was handed back per item — or rejected. `viewer="technician"`: read-only, a pending return can be cancelled.
 */
export function ReturnCard({ ret, viewer }: { ret: ReturnCardData; viewer: "warehouse" | "technician" }) {
	const router = useRouter();
	const status = ret.status as ReturnStatus;
	const pending = status === "PENDING";
	const [received, setReceived] = useState<Record<number, string>>(() => Object.fromEntries(ret.items.map((i) => [i.inventoryId, String(i.quantity)])));
	const [note, setNote] = useState("");
	const [rejecting, setRejecting] = useState(false);
	const [busy, setBusy] = useState(false);

	const receivedProblem = (item: ReturnCardData["items"][number]): string | null => {
		const text = received[item.inventoryId];
		const q = Number(text);
		if (text === "" || !Number.isFinite(q) || q < 0 || q > item.quantity + QTY_EPSILON) return `Between 0 and ${formatQty(item.quantity, item.inventory.unit)}`;
		if (!isValidQtyForUnit(q, item.inventory.unit)) return "Whole number";
		return null;
	};
	const anyProblem = ret.items.some((i) => receivedProblem(i));

	const run = async (action: () => Promise<{ success: boolean; message: string }>) => {
		setBusy(true);
		try {
			const res = await action();
			if (res.success) {
				toast.success(res.message);
				router.refresh();
			} else {
				toast.error(res.message);
			}
		} catch (err) {
			console.error("Return action failed:", err);
			toast.error("Something went wrong. Please try again.");
		} finally {
			setBusy(false);
		}
	};

	const confirm = () =>
		run(() =>
			confirmInventoryReturn({
				returnId: ret.id,
				received: ret.items.map((i) => ({ inventoryId: i.inventoryId, quantity: Number(received[i.inventoryId]) })),
				note,
			}),
		);

	return (
		<Card className='p-5 space-y-3' data-testid='return-card' data-return-id={ret.id}>
			<div className='flex flex-wrap items-start justify-between gap-2'>
				<div className='space-y-1 text-sm'>
					<h3 className='font-semibold text-lg flex items-center gap-2'>
						<Undo2 className='h-5 w-5 text-primary' />
						Return #{ret.id}
						{ret.employee ? ` · ${ret.employee.fullName}` : ""}
					</h3>
					<p className='text-xs text-gray-500'>
						Sent {formatDubaiDateTime(new Date(ret.createdAt))} · {ret.items.length} {ret.items.length === 1 ? "item" : "items"}
						{ret.recordedBy ? ` · recorded at the counter by ${ret.recordedBy.fullName}` : ""}
					</p>
					{ret.reason && (
						<p>
							<span className='font-medium'>Note:</span> {ret.reason}
						</p>
					)}
				</div>
				<Badge className={RETURN_STATUS_STYLE[status] ?? ""}>{RETURN_STATUS_LABEL[status] ?? ret.status}</Badge>
			</div>

			<div className='divide-y rounded border'>
				{ret.items.map((item) => {
					const got = item.quantityReceived;
					const short = got !== null && got < item.quantity - QTY_EPSILON;
					const problem = pending && viewer === "warehouse" ? receivedProblem(item) : null;
					return (
						<div key={item.id} className='flex flex-wrap items-center gap-3 p-3'>
							<div className='min-w-[10rem] flex-1'>
								<p className='font-medium'>{item.inventory.itemName}</p>
								{item.inventory.itemCode && <p className='text-xs text-gray-500'>{item.inventory.itemCode}</p>}
							</div>
							<p className='text-sm'>
								<span className='text-gray-500'>Handed back </span>
								<b>{formatQty(item.quantity, item.inventory.unit)}</b>
							</p>
							{pending && viewer === "warehouse" ? (
								<label className='text-xs text-gray-600'>
									Accepted
									<Input
										type='number'
										min='0'
										max={item.quantity}
										step={qtyStep(item.inventory.unit)}
										className='mt-1 w-28'
										value={received[item.inventoryId] ?? ""}
										onChange={(e) => setReceived((prev) => ({ ...prev, [item.inventoryId]: e.target.value }))}
										disabled={busy}
										data-testid='received-input'
									/>
									{problem && <span className='block text-red-600'>{problem}</span>}
								</label>
							) : status === "RECEIVED" && got !== null ? (
								<p className={`text-sm ${short ? "text-amber-700 font-medium" : "text-green-700"}`}>
									Accepted {formatQty(got, item.inventory.unit)}
									{short ? ` (${formatQty(item.quantity - got, item.inventory.unit)} not accepted, stays with the technician)` : ""}
								</p>
							) : null}
						</div>
					);
				})}
			</div>

			{status !== "PENDING" && (ret.decidedBy || ret.decisionNote) && (
				<div className='text-sm space-y-1'>
					{ret.decidedBy && status !== "CANCELLED" && (
						<p className='text-gray-600'>
							{status === "REJECTED" ? "Rejected" : "Received"} by {ret.decidedBy.fullName}
							{ret.decidedAt ? ` · ${formatDubaiDateTime(new Date(ret.decidedAt))}` : ""}
						</p>
					)}
					{ret.decisionNote && (
						<p className={status === "REJECTED" ? "text-red-700" : ""}>
							<span className='font-medium'>{status === "REJECTED" ? "Rejection reason:" : "Warehouse note:"}</span> {ret.decisionNote}
						</p>
					)}
				</div>
			)}
			{status === "CANCELLED" && ret.decidedAt && <p className='text-xs text-gray-500'>Cancelled {formatDubaiDateTime(new Date(ret.decidedAt))}</p>}

			{pending && viewer === "warehouse" && (
				<div className='space-y-2 border-t pt-3'>
					{!rejecting && <p className='text-xs text-gray-500'>Only the accepted quantity moves into the warehouse. Anything you don&apos;t accept stays in the technician&apos;s stock.</p>}
					<Textarea
						placeholder={rejecting ? "Reason for rejecting (optional)..." : "Note about what was received (optional), e.g. 1 damaged..."}
						value={note}
						onChange={(e) => setNote(e.target.value)}
						rows={2}
						maxLength={MAX_RETURN_NOTE_LENGTH}
						disabled={busy}
						data-testid='return-note'
					/>
					<div className='flex flex-wrap gap-2'>
						{!rejecting ? (
							<>
								<Button size='sm' onClick={confirm} disabled={busy || anyProblem} data-testid='confirm-return'>
									<CheckCircle className='h-4 w-4 mr-1' />
									Confirm received
								</Button>
								<Button size='sm' variant='destructive' onClick={() => setRejecting(true)} disabled={busy} data-testid='reject-return'>
									<XCircle className='h-4 w-4 mr-1' />
									Reject
								</Button>
							</>
						) : (
							<>
								<Button size='sm' variant='destructive' onClick={() => run(() => rejectInventoryReturn({ returnId: ret.id, reason: note }))} disabled={busy} data-testid='reject-return-confirm'>
									<XCircle className='h-4 w-4 mr-1' />
									Reject return
								</Button>
								<Button size='sm' variant='outline' onClick={() => setRejecting(false)} disabled={busy}>
									Back
								</Button>
							</>
						)}
					</div>
				</div>
			)}

			{pending && viewer === "technician" && (
				<div className='border-t pt-3'>
					<p className='text-xs text-gray-500 mb-2'>Waiting for the warehouse to confirm. Your stock changes when it does.</p>
					<Button size='sm' variant='outline' onClick={() => run(() => cancelInventoryReturn(ret.id))} disabled={busy} data-testid='cancel-return'>
						Cancel this return
					</Button>
				</div>
			)}
		</Card>
	);
}
