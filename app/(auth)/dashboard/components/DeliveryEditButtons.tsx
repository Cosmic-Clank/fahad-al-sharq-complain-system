"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useFieldArray, useForm, type Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ExternalLink, FileText, Pencil, Receipt, Undo2 } from "lucide-react";
import { toast } from "@/lib/notify";
import { translateMessage } from "@/lib/messages-ar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Loading } from "@/components/ui/loading";
import { BILL_MESSAGES, BILL_TYPES, MAX_BILL_BYTES } from "@/lib/inventory-bill-rules";
import { shrinkImageIfLarge } from "@/lib/shrink-image";
import { formatQty, qtyStep, unitLabel , type UnitRef } from "@/lib/inventory-units";
import { todayYmdDubai } from "@/lib/hr-dates";
import { deliveryEditSchema, EARLIEST_RESTOCK_DATE, type DeliveryEditValues } from "@/lib/warehouse-edit";
import { updatePurchaseOrderDelivery, voidPurchaseOrderDelivery } from "./warehouse-edit-actions";
import { VoidDialog } from "./RestockEditButtons";
import { computeVat, rateChoiceOf, sumVat, type VatMode, type VatRateChoice } from "@/lib/vat";
import { VatFields, VatSummary } from "./VatFields";

export interface EditableDelivery {
	anchorId: number;
	/** Dubai "YYYY-MM-DD" */
	day: string;
	notes: string | null;
	/** VAT rate of the delivery's lines (one bill); null when they have no VAT breakdown (recorded before VAT was added) */
	vatRate: number | null;
	hasBill: boolean;
	billUrl: string | null;
	lines: { id: number; itemName: string; unit: UnitRef; quantity: number; cost: number | null }[];
}

const money = (n: number) => String(Math.round(n * 100) / 100);
const aed = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "Edit" and "Void" for one received delivery on a purchase order, admins only (the server refuses everyone else). */
export default function DeliveryEditButtons({ delivery, poNumber }: { delivery: EditableDelivery; poNumber: string }) {
	const [editing, setEditing] = useState(false);
	const [voiding, setVoiding] = useState(false);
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
			{editing && <DeliveryEditDialog delivery={delivery} poNumber={poNumber} open={editing} onOpenChange={setEditing} />}
			{voiding && <VoidDialog open={voiding} onOpenChange={setVoiding} title={`Void this delivery on ${poNumber}?`} run={(reason) => voidPurchaseOrderDelivery({ anchorId: delivery.anchorId, reason })} />}
		</div>
	);
}

function DeliveryEditDialog({ delivery, poNumber, open, onOpenChange }: { delivery: EditableDelivery; poNumber: string; open: boolean; onOpenChange: (open: boolean) => void }) {
	const router = useRouter();
	const [error, setError] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const [bill, setBill] = useState<File | null>(null);
	const [billError, setBillError] = useState<string | null>(null);
	const schema = useMemo(() => deliveryEditSchema(delivery.lines.map((l) => l.unit), { vatOptional: delivery.vatRate === null }), [delivery.lines, delivery.vatRate]);

	const initial = useMemo<DeliveryEditValues>(
		() => ({
			lines: delivery.lines.map((l) => ({ quantity: String(l.quantity), cost: l.cost === null ? "" : money(l.cost) })),
			vatRate: rateChoiceOf(delivery.vatRate),
			vatMode: "INCL",
			date: delivery.day,
			notes: delivery.notes ?? "",
		}),
		[delivery]
	);
	const form = useForm<DeliveryEditValues>({ resolver: zodResolver(schema) as unknown as Resolver<DeliveryEditValues>, defaultValues: initial });
	const { fields } = useFieldArray({ control: form.control, name: "lines" });

	useEffect(() => {
		if (open) {
			form.reset(initial);
			setError(null);
			setBill(null);
			setBillError(null);
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open, delivery.anchorId]);

	const watched = form.watch("lines");
	const vatRate = form.watch("vatRate");
	const vatMode = form.watch("vatMode");
	// Live Net / VAT / Total of the lines that arrive (the server works the same numbers out again when saving)
	const parts = vatRate === "" ? [] : (watched ?? []).flatMap((l) => (Number(l?.quantity) > 0 && String(l?.cost ?? "").trim() !== "" && Number.isFinite(Number(l?.cost)) && Number(l.cost) >= 0 ? [computeVat(Number(l.cost), vatMode, Number(vatRate))] : []));
	const sum = sumVat(parts);
	const total = vatRate === "" ? (watched ?? []).reduce((s, l) => (Number(l?.quantity) > 0 && Number.isFinite(Number(l?.cost)) ? s + Number(l.cost) : s), 0) : sum.gross;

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
			formData.append("anchorId", String(delivery.anchorId));
			formData.append(
				"lines",
				JSON.stringify(
					delivery.lines.map((l, i) => ({
						transactionId: l.id,
						expectedQuantity: l.quantity,
						quantity: Number(values.lines[i].quantity),
						cost: Number(values.lines[i].cost),
					}))
				)
			);
			formData.append("vatRate", values.vatRate);
			formData.append("vatMode", values.vatMode);
			formData.append("date", values.date);
			formData.append("notes", values.notes);
			if (bill) formData.append("bill", bill);
			const result = await updatePurchaseOrderDelivery(formData);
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
						Edit delivery on <span translate='no'>{poNumber}</span>
					</DialogTitle>
					<DialogDescription>
						Correct what actually arrived and what it cost. A changed quantity changes the stock and the order&apos;s received totals by the difference. Set a quantity to 0 for an item that did not arrive.
					</DialogDescription>
				</DialogHeader>

				<Form {...form}>
					<form onSubmit={form.handleSubmit(onSubmit)} noValidate className='space-y-4'>
						<div className='space-y-2'>
							<div className='hidden sm:grid sm:grid-cols-[1fr_130px_130px] gap-2 text-xs font-medium text-gray-500'>
								<span>Item</span>
								<span>Quantity</span>
								<span>Cost (AED{vatRate === "" ? "" : vatMode === "INCL" ? ", incl. VAT" : ", excl. VAT"})</span>
							</div>
							{fields.map((f, i) => {
								const line = delivery.lines[i];
								return (
									<div key={f.id} className='grid gap-2 sm:grid-cols-[1fr_130px_130px] items-start'>
										<div className='text-sm pt-2'>
											<span className='font-medium'>{line.itemName}</span>
											<span className='block text-xs text-gray-500'>Recorded: {formatQty(line.quantity, line.unit)}</span>
										</div>
										<FormField
											control={form.control}
											name={`lines.${i}.quantity`}
											render={({ field }) => (
												<FormItem>
													<FormControl>
														<div className='relative'>
															<Input type='number' inputMode='decimal' min='0' step={qtyStep(line.unit)} disabled={saving} aria-label={`Quantity: ${line.itemName}`} className='pr-9' {...field} />
															<span className='absolute right-3 top-1/2 -translate-y-1/2 text-xs text-gray-500'>{unitLabel(line.unit)}</span>
														</div>
													</FormControl>
													<FormMessage />
												</FormItem>
											)}
										/>
										<FormField
											control={form.control}
											name={`lines.${i}.cost`}
											render={({ field }) => (
												<FormItem>
													<FormControl>
														<Input type='number' inputMode='decimal' min='0' step='0.01' disabled={saving} aria-label={`Cost: ${line.itemName}`} {...field} />
													</FormControl>
													<FormMessage />
												</FormItem>
											)}
										/>
									</div>
								);
							})}
							<VatFields idPrefix={`delivery-${delivery.anchorId}`} rate={vatRate} mode={vatMode} onRateChange={(v: VatRateChoice) => form.setValue("vatRate", v)} onModeChange={(v: VatMode) => form.setValue("vatMode", v)} allowNotRecorded={delivery.vatRate === null} disabled={saving} />
							<VatSummary breakdown={parts.length > 0 ? { rate: Number(vatRate), ...sum } : null} notRecorded={vatRate === ""} label='Delivery total' />
							<p className='text-sm font-semibold'>Delivery total{vatRate === "" ? "" : " (incl. VAT)"}: AED {aed(total)}</p>
						</div>

						<FormField
							control={form.control}
							name='date'
							render={({ field }) => (
								<FormItem>
									<FormLabel>
										Delivery date <span className='text-red-500'>*</span>
									</FormLabel>
									<FormControl>
										<Input type='date' min={EARLIEST_RESTOCK_DATE} max={todayYmdDubai()} disabled={saving} {...field} />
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
										<Textarea rows={2} maxLength={500} disabled={saving} {...field} />
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>

						<div className='space-y-1'>
							<label htmlFor={`delivery-bill-${delivery.anchorId}`} className='text-sm font-medium flex items-center gap-1'>
								<Receipt className='h-4 w-4' /> Bill
							</label>
							<p className='text-xs text-gray-600'>
								{delivery.hasBill ? "A bill is on file" : "No bill is on file"}
								{delivery.billUrl && (
									<>
										{" - "}
										<a href={delivery.billUrl} target='_blank' rel='noopener noreferrer' className='inline-flex items-center gap-1 text-primary hover:underline'>
											View <ExternalLink className='h-3 w-3' />
										</a>
									</>
								)}
								. Choose a file to replace it (it applies to every item of this delivery).
							</p>
							<Input id={`delivery-bill-${delivery.anchorId}`} type='file' accept='image/jpeg,image/png,application/pdf' onChange={(e) => onBillChange(e.target.files?.[0])} disabled={saving} className='cursor-pointer' />
							{bill && (
								<p className='text-xs text-green-700 flex items-center gap-1'>
									<FileText className='h-3.5 w-3.5' /> {bill.name} ({(bill.size / 1024 / 1024).toFixed(2)} MB)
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
