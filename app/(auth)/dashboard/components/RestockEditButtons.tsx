"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm, useWatch, type Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ExternalLink, FileText, Pencil, Receipt, Undo2 } from "lucide-react";
import { toast } from "@/lib/notify";
import { translateMessage } from "@/lib/messages-ar";
import { Button } from "@/components/ui/button";
import { PendingButton } from "@/components/ui/pending-button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Loading } from "@/components/ui/loading";
import { BILL_MESSAGES, BILL_TYPES, MAX_BILL_BYTES } from "@/lib/inventory-bill-rules";
import { shrinkImageIfLarge } from "@/lib/shrink-image";
import { formatQty, qtyStep, unitLabel , type UnitRef } from "@/lib/inventory-units";
import { todayYmdDubai } from "@/lib/hr-dates";
import { EARLIEST_RESTOCK_DATE, MAX_RESTOCK_NOTE, MAX_SUPPLIER_NAME, MAX_VOID_REASON, restockEditSchema, unitPriceText, type RestockEditValues } from "@/lib/warehouse-edit";
import { inventoryBasePath } from "@/lib/inventory-paths";
import { updateRestock, voidRestock } from "./warehouse-edit-actions";
import { computeVat, rateChoiceOf, storedVat, type VatMode, type VatRateChoice } from "@/lib/vat";
import { VatFields, VatSummary } from "./VatFields";

/** What the edit form needs to know about one restock (a row of the Restock Costs report). */
export interface EditableRestock {
	id: number;
	itemName: string;
	unit: UnitRef;
	quantity: number;
	cost: number | null;
	/** VAT breakdown; null on restocks recorded before VAT was added */
	vatRate: number | null;
	vatAmount: number | null;
	/** Dubai "YYYY-MM-DD" */
	day: string;
	supplierName: string | null;
	userNote: string;
	hasBill: boolean;
	billUrl: string | null;
	/** Live restocks (this one included) sharing the bill file: restocked together on one invoice. A new file replaces it on all of them. */
	sharedBillCount?: number;
	purchaseOrderId: number | null;
	poNumber: string | null;
}

const money = (n: number) => String(Math.round(n * 100) / 100);

/** "Edit" and "Void" for one restock row, shown to admins only (the server refuses everyone else). */
export default function RestockEditButtons({ restock }: { restock: EditableRestock }) {
	const [editing, setEditing] = useState(false);
	const [voiding, setVoiding] = useState(false);

	// A delivery on a purchase order is corrected on the order: its lines, bill and status move together
	if (restock.purchaseOrderId !== null) {
		return (
			<Link href={`${inventoryBasePath("admin")}/purchase-orders/${restock.purchaseOrderId}`} className='text-xs text-primary underline whitespace-nowrap' translate='no'>
				Edit on {restock.poNumber}
			</Link>
		);
	}

	return (
		<div className='flex gap-1'>
			<Button type='button' size='sm' variant='outline' className='h-7 gap-1 px-2' onClick={() => setEditing(true)}>
				<Pencil className='h-3 w-3' />
				Edit
			</Button>
			<Button type='button' size='sm' variant='outline' className='h-7 gap-1 px-2 text-red-600 hover:text-red-700' onClick={() => setVoiding(true)}>
				<Undo2 className='h-3 w-3' />
				Void
			</Button>
			{editing && <RestockEditDialog restock={restock} open={editing} onOpenChange={setEditing} />}
			{voiding && <VoidDialog open={voiding} onOpenChange={setVoiding} title={`Void this restock of ${restock.itemName}?`} run={(reason) => voidRestock({ id: restock.id, reason })} />}
		</div>
	);
}

function RestockEditDialog({ restock, open, onOpenChange }: { restock: EditableRestock; open: boolean; onOpenChange: (open: boolean) => void }) {
	const router = useRouter();
	const [error, setError] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const [bill, setBill] = useState<File | null>(null);
	const [billError, setBillError] = useState<string | null>(null);
	// A restock with no VAT breakdown (recorded before VAT was added) may stay without one: the VAT select then offers "Not recorded"
	const canLeaveVatUnrecorded = restock.vatRate === null && restock.cost !== null;
	const schema = useMemo(() => restockEditSchema(restock.unit, { costOptional: restock.cost === null, vatOptional: restock.vatRate === null }), [restock.unit, restock.cost, restock.vatRate]);

	const initial = useMemo<RestockEditValues>(
		() => ({
			quantity: String(restock.quantity),
			cost: restock.cost === null ? "" : money(restock.cost),
			unitPrice: unitPriceText(restock.cost, restock.quantity),
			// the amount shown is the saved VAT-inclusive total; a restock with no cost yet starts at 5% like any new one
			vatRate: restock.cost === null ? "5" : rateChoiceOf(restock.vatRate),
			vatMode: "INCL",
			date: restock.day,
			supplierName: restock.supplierName ?? "",
			notes: restock.userNote,
		}),
		[restock]
	);
	const form = useForm<RestockEditValues>({ resolver: zodResolver(schema) as unknown as Resolver<RestockEditValues>, defaultValues: initial });

	useEffect(() => {
		if (open) {
			form.reset(initial);
			setError(null);
			setBill(null);
			setBillError(null);
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open, restock.id]);

	const costText = useWatch({ control: form.control, name: "cost" });
	const vatRate = useWatch({ control: form.control, name: "vatRate" });
	const vatMode = useWatch({ control: form.control, name: "vatMode" });
	const typed = Number(costText);
	const vatPreview = vatRate !== "" && costText.trim() !== "" && Number.isFinite(typed) && typed > 0 ? computeVat(typed, vatMode, Number(vatRate)) : null;
	const savedVat = storedVat(restock.cost, restock.vatRate, restock.vatAmount);
	const quantityText = useWatch({ control: form.control, name: "quantity" });
	const quantityNumber = Number(quantityText);
	const quantityDiff = Number.isFinite(quantityNumber) && quantityText.trim() !== "" ? quantityNumber - restock.quantity : 0;

	// The total and the price per unit follow each other (the bill usually shows one or the other)
	const onCostChange = (value: string) => {
		const q = Number(form.getValues("quantity"));
		form.setValue("unitPrice", value.trim() !== "" && Number.isFinite(Number(value)) ? unitPriceText(Number(value), q) : "");
	};
	const onQuantityChange = (value: string) => {
		const cost = form.getValues("cost");
		form.setValue("unitPrice", cost.trim() !== "" && Number.isFinite(Number(cost)) ? unitPriceText(Number(cost), Number(value)) : "");
	};
	const onUnitPriceChange = (value: string) => {
		const q = Number(form.getValues("quantity"));
		if (value.trim() !== "" && Number.isFinite(Number(value)) && q > 0) form.setValue("cost", money(Number(value) * q), { shouldValidate: form.formState.isSubmitted });
	};

	const onBillChange = async (file: File | undefined) => {
		setBillError(null);
		if (!file) return setBill(null);
		const prepared = await shrinkImageIfLarge(file);
		if (!BILL_TYPES[prepared.type] || prepared.size > MAX_BILL_BYTES) {
			setBill(null);
			setBillError(BILL_MESSAGES.invalidBill);
			return;
		}
		setBill(prepared);
	};

	const onSubmit = async () => {
		// The resolver hands over parsed numbers; the server wants the text the admin typed and parses it itself
		const values = form.getValues();
		setSaving(true);
		setError(null);
		try {
			const formData = new FormData();
			formData.append("id", String(restock.id));
			formData.append("expectedQuantity", String(restock.quantity));
			formData.append("quantity", values.quantity);
			formData.append("cost", values.cost);
			formData.append("vatRate", values.vatRate);
			formData.append("vatMode", values.vatMode);
			formData.append("date", values.date);
			formData.append("supplierName", values.supplierName);
			formData.append("notes", values.notes);
			if (bill) formData.append("bill", bill);
			const result = await updateRestock(formData);
			if (result.success) {
				toast.success(result.message);
				onOpenChange(false);
				router.refresh();
			} else {
				setError(translateMessage(result.message));
				toast.error(result.message);
			}
		} catch {
			setError(translateMessage("Something went wrong. Please try again."));
		} finally {
			setSaving(false);
		}
	};

	return (
		<Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
			<DialogContent className='sm:max-w-lg max-h-[90vh] overflow-y-auto'>
				<DialogHeader>
					<DialogTitle className='flex items-center gap-2'>
						<Pencil className='h-5 w-5' />
						Edit restock
					</DialogTitle>
					<DialogDescription>
						<strong>{restock.itemName}</strong>: this corrects the restock in place. Changing the quantity changes the item&apos;s stock by the difference.
					</DialogDescription>
				</DialogHeader>

				<Form {...form}>
					<form onSubmit={form.handleSubmit(onSubmit)} noValidate className='space-y-4'>
						<div className='grid grid-cols-2 gap-3'>
							<FormField
								control={form.control}
								name='quantity'
								render={({ field }) => (
									<FormItem>
										<FormLabel>
											Quantity ({unitLabel(restock.unit)}) <span className='text-red-500'>*</span>
										</FormLabel>
										<FormControl>
											<Input
												type='number'
												inputMode='decimal'
												min='0'
												step={qtyStep(restock.unit)}
												disabled={saving}
												{...field}
												onChange={(e) => {
													field.onChange(e);
													onQuantityChange(e.target.value);
												}}
											/>
										</FormControl>
										{Math.abs(quantityDiff) > 1e-6 && (
											<p className={`text-xs ${quantityDiff > 0 ? "text-green-700" : "text-red-700"}`}>
												Stock {quantityDiff > 0 ? "+" : "-"}
												{formatQty(Math.abs(quantityDiff), restock.unit)}
											</p>
										)}
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name='date'
								render={({ field }) => (
									<FormItem>
										<FormLabel>
											Date <span className='text-red-500'>*</span>
										</FormLabel>
										<FormControl>
											<Input type='date' min={EARLIEST_RESTOCK_DATE} max={todayYmdDubai()} disabled={saving} {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
						</div>

						<div className='grid grid-cols-2 gap-3'>
							<FormField
								control={form.control}
								name='cost'
								render={({ field }) => (
									<FormItem>
										<FormLabel>
											Total cost (AED{vatRate === "" ? "" : vatMode === "INCL" ? ", incl. VAT" : ", excl. VAT"}) {restock.cost !== null && <span className='text-red-500'>*</span>}
										</FormLabel>
										<FormControl>
											<Input
												type='number'
												inputMode='decimal'
												min='0'
												step='0.01'
												disabled={saving}
												{...field}
												onChange={(e) => {
													field.onChange(e);
													onCostChange(e.target.value);
												}}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
							<FormField
								control={form.control}
								name='unitPrice'
								render={({ field }) => (
									<FormItem>
										<FormLabel>Price per unit (AED)</FormLabel>
										<FormControl>
											<Input
												type='number'
												inputMode='decimal'
												min='0'
												step='0.01'
												disabled={saving}
												{...field}
												onChange={(e) => {
													field.onChange(e);
													onUnitPriceChange(e.target.value);
												}}
											/>
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>
						</div>
						<p className='-mt-2 text-xs text-gray-500'>The total and the price per unit follow each other. The VAT choice below says whether the amount typed includes VAT.</p>

						<div className='space-y-2'>
							<VatFields idPrefix={`restock-${restock.id}`} rate={vatRate} mode={vatMode} onRateChange={(v: VatRateChoice) => form.setValue("vatRate", v)} onModeChange={(v: VatMode) => form.setValue("vatMode", v)} allowNotRecorded={canLeaveVatUnrecorded} disabled={saving} />
							<VatSummary breakdown={vatPreview} notRecorded={vatRate === ""} />
							<p className='text-xs text-gray-500'>
								{savedVat ? `Saved now: net AED ${savedVat.net.toFixed(2)} + VAT ${savedVat.rate}% AED ${savedVat.vat.toFixed(2)} = AED ${savedVat.gross.toFixed(2)}.` : restock.cost !== null ? `Saved now: AED ${restock.cost.toFixed(2)} with no VAT breakdown (recorded before VAT was added).` : ""}
							</p>
						</div>

						<FormField
							control={form.control}
							name='supplierName'
							render={({ field }) => (
								<FormItem>
									<FormLabel>Supplier</FormLabel>
									<FormControl>
										<Input maxLength={MAX_SUPPLIER_NAME} placeholder='Who you bought it from (optional)' disabled={saving} {...field} />
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>

						<FormField
							control={form.control}
							name='notes'
							render={({ field }) => (
								<FormItem>
									<FormLabel>Note</FormLabel>
									<FormControl>
										<Textarea rows={2} maxLength={MAX_RESTOCK_NOTE} disabled={saving} {...field} />
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>

						<div className='space-y-1'>
							<label htmlFor={`restock-bill-${restock.id}`} className='text-sm font-medium flex items-center gap-1'>
								<Receipt className='h-4 w-4' /> Bill
							</label>
							{restock.hasBill ? (
								<p className='text-xs text-gray-600'>
									A bill is on file
									{restock.billUrl && (
										<>
											{" - "}
											<a href={restock.billUrl} target='_blank' rel='noopener noreferrer' className='inline-flex items-center gap-1 text-primary hover:underline'>
												View <ExternalLink className='h-3 w-3' />
											</a>
										</>
									)}
									. Choose a file only to replace it.
								</p>
							) : (
								<p className='text-xs text-gray-600'>No bill is on file. You can attach one.</p>
							)}
							{restock.hasBill && (restock.sharedBillCount ?? 1) > 1 && (
								<p className='text-xs text-amber-800' data-testid='shared-bill-note'>
									This bill belongs to one invoice of {restock.sharedBillCount} items restocked together. A new file replaces it on all {restock.sharedBillCount} of them; the other changes here apply to this item only.
								</p>
							)}
							<Input id={`restock-bill-${restock.id}`} type='file' accept='image/jpeg,image/png,application/pdf' onChange={(e) => onBillChange(e.target.files?.[0])} disabled={saving} className='cursor-pointer' />
							{bill && (
								<p className='text-xs text-green-700 flex items-center gap-1'>
									<FileText className='h-3.5 w-3.5' /> {bill.name} ({(bill.size / 1024 / 1024).toFixed(2)} MB) (replaces the current bill when you save)
								</p>
							)}
							{billError && <p className='text-xs text-red-600'>{translateMessage(billError)}</p>}
						</div>

						{error && <p className='rounded border border-red-200 bg-red-50 p-3 text-sm text-red-600'>{error}</p>}

						<DialogFooter>
							<Button type='button' variant='outline' onClick={() => onOpenChange(false)} disabled={saving}>
								Cancel
							</Button>
							<Button type='submit' disabled={saving || !!billError}>
								{saving ? (
									<>
										<Loading />
										Saving...
									</>
								) : (
									"Save changes"
								)}
							</Button>
						</DialogFooter>
					</form>
				</Form>
			</DialogContent>
		</Dialog>
	);
}

/** Confirmation with a required reason, used to void a restock or a whole delivery. */
export function VoidDialog({ open, onOpenChange, title, run }: { open: boolean; onOpenChange: (open: boolean) => void; title: string; run: (reason: string) => Promise<{ success: boolean; message: string }> }) {
	const router = useRouter();
	const [reason, setReason] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const confirm = async (e: React.MouseEvent) => {
		e.preventDefault(); // keep the dialog open while working
		setBusy(true);
		setError(null);
		try {
			const result = await run(reason);
			if (result.success) {
				toast.success(result.message);
				onOpenChange(false);
				router.refresh();
			} else {
				setError(translateMessage(result.message));
			}
		} catch {
			setError(translateMessage("Something went wrong. Please try again."));
		} finally {
			setBusy(false);
		}
	};

	return (
		<AlertDialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>{title}</AlertDialogTitle>
					<AlertDialogDescription>
						Use this for a restock that should never have been recorded. The stock it added is taken back out, and it no longer counts in Restock Costs or the order&apos;s totals. It stays in the history, marked as voided. If the stock was
						already used, it can&apos;t be voided.
					</AlertDialogDescription>
				</AlertDialogHeader>
				<div className='space-y-1'>
					<label htmlFor='void-reason' className='text-sm font-medium'>
						Reason <span className='text-red-500'>*</span>
					</label>
					<Textarea id='void-reason' value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={MAX_VOID_REASON} placeholder='e.g. Entered twice by mistake' disabled={busy} />
				</div>
				{error && <p className='rounded border border-red-200 bg-red-50 p-3 text-sm text-red-600'>{error}</p>}
				<AlertDialogFooter className='gap-2'>
					<AlertDialogCancel disabled={busy}>Back</AlertDialogCancel>
					<AlertDialogAction asChild>
						<PendingButton onClick={confirm} pending={busy} className='bg-red-600 hover:bg-red-700'>
							Void
						</PendingButton>
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}
