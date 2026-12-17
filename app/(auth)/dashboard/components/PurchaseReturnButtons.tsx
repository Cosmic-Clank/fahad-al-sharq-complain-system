"use client";

import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { FileText, PackageX, Receipt, Undo2 } from "lucide-react";
import { toast } from "@/lib/notify";
import { translateMessage } from "@/lib/messages-ar";
import { Button } from "@/components/ui/button";
import { PendingButton } from "@/components/ui/pending-button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { BILL_TYPES, MAX_BILL_BYTES } from "@/lib/inventory-bill-rules";
import { shrinkImageIfLarge } from "@/lib/shrink-image";
import { formatQty, isValidQtyForUnit, QTY_EPSILON, qtyStep } from "@/lib/inventory-units";
import { todayYmdDubai } from "@/lib/hr-dates";
import { allocateReturn, EARLIEST_RETURN_DATE, MAX_RETURN_REASON, PURCHASE_RETURN_MESSAGES as M } from "@/lib/purchase-returns";
import { createPurchaseReturn, voidPurchaseReturn, type ReturnableDelivery, type ReturnableLine } from "./purchase-return-actions";

const aed = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "Return to supplier" on a purchase order: pick delivered lines and quantities (or a whole delivery), reason, date, optional credit note. */
export function ReturnToSupplierButton({ poId, poNumber, deliveries }: { poId: number; poNumber: string; deliveries: ReturnableDelivery[] }) {
	const [open, setOpen] = useState(false);
	const returnable = deliveries.filter((d) => d.lines.some((l) => l.remaining > 0));
	return (
		<>
			<Button type='button' variant='outline' size='sm' className='gap-1' onClick={() => setOpen(true)} disabled={returnable.length === 0} title={returnable.length === 0 ? "Nothing left to return on this order" : undefined}>
				<Undo2 className='h-4 w-4' /> Return to supplier
			</Button>
			{open && <ReturnDialog poId={poId} poNumber={poNumber} deliveries={returnable} open={open} onOpenChange={setOpen} />}
		</>
	);
}

function ReturnDialog({ poId, poNumber, deliveries, open, onOpenChange }: { poId: number; poNumber: string; deliveries: ReturnableDelivery[]; open: boolean; onOpenChange: (open: boolean) => void }) {
	const router = useRouter();
	const today = todayYmdDubai();
	const [qty, setQty] = useState<Record<number, string>>({});
	const [date, setDate] = useState(today);
	const [reason, setReason] = useState("");
	const [file, setFile] = useState<File | null>(null);
	const [fileError, setFileError] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const allLines = useMemo(() => deliveries.flatMap((d) => d.lines.map((l) => ({ ...l, day: d.day }))), [deliveries]);

	// Quantity per line as a number; blank = 0 = not returned
	const parsed = allLines.map((l) => {
		const text = qty[l.transactionId] ?? "";
		const q = text.trim() === "" ? 0 : Number(text);
		return { line: l, q };
	});
	const chosen = parsed.filter((p) => p.q > 0);

	const lineProblem = (l: ReturnableLine, q: number): string | null => {
		if (!Number.isFinite(q) || q < 0) return M.quantityInvalid;
		if (q <= 0) return null;
		if (!isValidQtyForUnit(q, l.unit)) return M.quantityWhole;
		if (q > l.remaining + QTY_EPSILON) return `Only ${formatQty(l.remaining, l.unit)} of this delivery is left to return.`;
		if (q > l.stock + QTY_EPSILON) return `Only ${formatQty(l.stock, l.unit)} in stock.`;
		return null;
	};

	// Live estimate (the server works the value out again from the saved delivery)
	let gross = 0;
	let net = 0;
	let vat = 0;
	let plain = 0;
	for (const p of chosen) {
		if (lineProblem(p.line, p.q)) continue;
		try {
			const v = allocateReturn({ quantity: p.line.delivered, cost: p.line.cost, vatRate: p.line.vatRate, vatAmount: p.line.vatAmount }, { quantity: p.line.returned, cost: p.line.returnedCost, vatAmount: p.line.returnedVat }, p.q);
			gross += Math.round(v.gross * 100);
			if (v.vat !== null && v.net !== null) {
				net += Math.round(v.net * 100);
				vat += Math.round(v.vat * 100);
			} else plain += Math.round(v.gross * 100);
		} catch {
			/* shown as a line problem on submit */
		}
	}

	const fillDelivery = (d: ReturnableDelivery) =>
		setQty((s) => {
			const next = { ...s };
			for (const l of d.lines) next[l.transactionId] = l.remaining > 0 ? String(l.remaining) : "";
			return next;
		});
	const clearDelivery = (d: ReturnableDelivery) =>
		setQty((s) => {
			const next = { ...s };
			for (const l of d.lines) delete next[l.transactionId];
			return next;
		});

	const onFileChange = async (f: File | undefined) => {
		setFileError(null);
		if (!f) return setFile(null);
		const prepared = await shrinkImageIfLarge(f);
		if (!BILL_TYPES[prepared.type] || prepared.size > MAX_BILL_BYTES) {
			setFile(null);
			setFileError(M.invalidCreditNote);
			return;
		}
		setFile(prepared);
	};

	const submit = async (e: React.FormEvent) => {
		e.preventDefault();
		setError(null);
		if (chosen.length === 0) return setError(M.linesRequired);
		for (const p of parsed) {
			const problem = lineProblem(p.line, p.q);
			if (problem) return setError("Please fix the items marked in red.");
		}
		if (reason.trim().length < 3) return setError(reason.trim() === "" ? M.reasonRequired : M.reasonShort);
		if (!date) return setError(M.dateRequired);
		if (date > today) return setError(M.dateFuture);
		for (const p of chosen) if (date < p.line.day) return setError(M.dateBeforeDelivery);

		const formData = new FormData();
		formData.append("purchaseOrderId", String(poId));
		formData.append("lines", JSON.stringify(chosen.map((p) => ({ transactionId: p.line.transactionId, quantity: p.q }))));
		formData.append("returnDate", date);
		formData.append("reason", reason.trim());
		if (file) formData.append("creditNote", file);
		setSaving(true);
		try {
			const result = await createPurchaseReturn(formData);
			if (result.success) {
				toast.success(result.message);
				onOpenChange(false);
				router.refresh();
			} else setError(translateMessage(result.message));
		} catch {
			setError(translateMessage(M.failed));
		} finally {
			setSaving(false);
		}
	};

	return (
		<Dialog open={open} onOpenChange={(o) => !saving && onOpenChange(o)}>
			<DialogContent className='sm:max-w-2xl max-h-[90vh] overflow-y-auto'>
				<DialogHeader>
					<DialogTitle>Return goods to the supplier: {poNumber}</DialogTitle>
					<DialogDescription>
						Choose what is going back. The stock is taken out of the warehouse at once, and the value (from the delivery&apos;s own cost and VAT) is deducted in Restock Costs. A return can&apos;t be edited, only voided by an admin.
					</DialogDescription>
				</DialogHeader>
				<form onSubmit={submit} className='space-y-4' data-testid='return-form'>
					{deliveries.map((d) => (
						<div key={d.key} className='rounded border'>
							<div className='flex flex-wrap items-center justify-between gap-2 border-b bg-gray-50 px-3 py-2'>
								<span className='text-sm font-medium'>Delivery of {d.date}</span>
								<div className='flex gap-2'>
									<Button type='button' size='sm' variant='outline' className='h-7 gap-1 px-2' onClick={() => fillDelivery(d)} disabled={saving} data-testid='return-whole'>
										<PackageX className='h-3.5 w-3.5' /> Return the whole delivery
									</Button>
									<Button type='button' size='sm' variant='ghost' className='h-7 px-2' onClick={() => clearDelivery(d)} disabled={saving}>
										Clear
									</Button>
								</div>
							</div>
							<div className='divide-y'>
								{d.lines.map((l) => {
									const text = qty[l.transactionId] ?? "";
									const q = text.trim() === "" ? 0 : Number(text);
									const problem = lineProblem(l, q);
									return (
										<div key={l.transactionId} className='grid grid-cols-[1fr_130px] items-start gap-3 px-3 py-2'>
											<div className='text-sm'>
												<span className='font-medium'>{l.itemName}</span>
												{l.itemCode && <span className='ml-2 text-xs text-gray-500'>{l.itemCode}</span>}
												<span className='block text-xs text-gray-500'>
													Delivered {formatQty(l.delivered, l.unit)}
													{l.returned > 0 && <> · already returned {formatQty(l.returned, l.unit)}</>} · can return up to {formatQty(l.remaining, l.unit)} · in stock {formatQty(l.stock, l.unit)}
												</span>
												{problem && <span className='block text-xs text-red-600'>{translateMessage(problem)}</span>}
											</div>
											<Input
												type='number'
												inputMode='decimal'
												min={0}
												step={qtyStep(l.unit)}
												placeholder='0'
												value={text}
												onChange={(e) => setQty((s) => ({ ...s, [l.transactionId]: e.target.value }))}
												disabled={saving || l.remaining <= 0}
												aria-label={`Quantity of ${l.itemName} to return`}
												data-testid={`return-qty-${l.transactionId}`}
											/>
										</div>
									);
								})}
							</div>
						</div>
					))}

					{gross > 0 && (
						<p className='rounded border border-blue-200 bg-blue-50 p-3 text-sm' data-testid='return-preview'>
							Value to be credited (estimate): <span className='font-semibold'>AED {aed(gross / 100)}</span> incl. VAT
							{net + vat > 0 && (
								<span className='text-gray-600'>
									{" "}
									(net {aed(net / 100)} + VAT {aed(vat / 100)})
								</span>
							)}
							{plain > 0 && <span className='block text-xs text-gray-600'>AED {aed(plain / 100)} of it is from a delivery recorded before VAT was added (no VAT breakdown).</span>}
						</p>
					)}

					<div className='grid gap-3 sm:grid-cols-2'>
						<div className='space-y-1'>
							<label htmlFor='return-date' className='text-sm font-medium'>
								Date returned <span className='text-red-500'>*</span>
							</label>
							<input id='return-date' type='date' value={date} min={EARLIEST_RETURN_DATE} max={today} onChange={(e) => setDate(e.target.value)} disabled={saving} className='h-9 w-full rounded-md border border-input bg-white px-3 text-sm' />
						</div>
						<div className='space-y-1'>
							<label htmlFor='return-credit-note' className='text-sm font-medium flex items-center gap-1'>
								<Receipt className='h-4 w-4' /> Credit note / supplier document <span className='text-xs font-normal text-gray-500'>(optional)</span>
							</label>
							<Input id='return-credit-note' type='file' accept='image/jpeg,image/png,application/pdf' onChange={(e) => onFileChange(e.target.files?.[0])} disabled={saving} className='cursor-pointer' />
							{file && (
								<p className='text-xs text-green-700 flex items-center gap-1'>
									<FileText className='h-3.5 w-3.5' /> {file.name} ({(file.size / 1024 / 1024).toFixed(2)} MB)
								</p>
							)}
							{fileError && <p className='text-xs text-red-600'>{translateMessage(fileError)}</p>}
						</div>
					</div>
					<div className='space-y-1'>
						<label htmlFor='return-reason' className='text-sm font-medium'>
							Reason <span className='text-red-500'>*</span>
						</label>
						<Textarea id='return-reason' rows={2} maxLength={MAX_RETURN_REASON} value={reason} onChange={(e) => setReason(e.target.value)} disabled={saving} placeholder='e.g. Damaged on arrival / wrong model delivered' />
					</div>

					{error && (
						<p className='rounded border border-red-200 bg-red-50 p-3 text-sm text-red-600' data-testid='return-error'>
							{translateMessage(error)}
						</p>
					)}
					<DialogFooter className='gap-2'>
						<Button type='button' variant='outline' onClick={() => onOpenChange(false)} disabled={saving}>
							Cancel
						</Button>
						<PendingButton type='submit' pending={saving} disabled={!!fileError} data-testid='return-submit'>
							Record return
						</PendingButton>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

/** Admin only (the server refuses everyone else): void a purchase return recorded by mistake. */
export function VoidPurchaseReturnButton({ id, number }: { id: number; number: string }) {
	const router = useRouter();
	const [open, setOpen] = useState(false);
	const [reason, setReason] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const confirm = async (e: React.MouseEvent) => {
		e.preventDefault();
		setBusy(true);
		setError(null);
		try {
			const result = await voidPurchaseReturn({ id, reason });
			if (result.success) {
				toast.success(result.message);
				setOpen(false);
				router.refresh();
			} else setError(translateMessage(result.message));
		} catch {
			setError(translateMessage(M.failed));
		} finally {
			setBusy(false);
		}
	};

	return (
		<>
			<Button type='button' size='sm' variant='outline' className='h-7 gap-1 px-2 text-red-600 hover:text-red-700' onClick={() => setOpen(true)} data-testid={`void-return-${id}`}>
				Void
			</Button>
			<AlertDialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Void purchase return {number}?</AlertDialogTitle>
						<AlertDialogDescription>
							Use this for a return recorded by mistake. The goods are counted back into the warehouse stock, the order&apos;s returned quantities go down again, and the return no longer reduces the totals in Restock Costs. It stays in the list, marked as voided.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<div className='space-y-1'>
						<label htmlFor={`void-return-reason-${id}`} className='text-sm font-medium'>
							Reason <span className='text-red-500'>*</span>
						</label>
						<Textarea id={`void-return-reason-${id}`} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={MAX_RETURN_REASON} placeholder='e.g. Recorded against the wrong order' disabled={busy} />
					</div>
					{error && <p className='rounded border border-red-200 bg-red-50 p-3 text-sm text-red-600'>{error}</p>}
					<AlertDialogFooter className='gap-2'>
						<AlertDialogCancel disabled={busy}>Back</AlertDialogCancel>
						<AlertDialogAction asChild>
							<PendingButton onClick={confirm} pending={busy} className='bg-red-600 hover:bg-red-700'>
								Void return
							</PendingButton>
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</>
	);
}
