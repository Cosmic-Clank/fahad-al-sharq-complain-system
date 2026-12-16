"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useForm, useWatch, type Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { ArrowRight, Scale } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Loading } from "@/components/ui/loading";
import { toast } from "@/lib/notify";
import { translateMessage } from "@/lib/messages-ar";
import { formatQty, qtyStep, QTY_EPSILON, unitLabel , type UnitRef } from "@/lib/inventory-units";
import { todayYmdDubai } from "@/lib/hr-dates";
import { adjustmentFormSchema, EARLIEST_ADJUSTMENT_DATE, MAX_REASON_LENGTH, type AdjustmentFormValues } from "@/lib/stock-adjustment";
import { adjustInventoryStock } from "./stock-adjustment-actions";

export interface AdjustableItem {
	id: number;
	itemName: string;
	/** The system quantity the user is looking at; the adjustment is refused if stock no longer matches it */
	quantity: number;
	unit: UnitRef;
}

/**
 * "Adjust stock": enter the quantity actually counted, why it differs, and the date of the count.
 * Used from the item page and from the All Items table.
 */
export default function AdjustStockDialog({ item, open, onOpenChange }: { item: AdjustableItem | null; open: boolean; onOpenChange: (open: boolean) => void }) {
	const router = useRouter();
	const [error, setError] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const unit = item?.unit ?? "PIECES";
	const schema = useMemo(() => adjustmentFormSchema(unit), [unit]);

	const form = useForm<AdjustmentFormValues>({
		resolver: zodResolver(schema) as unknown as Resolver<AdjustmentFormValues>,
		defaultValues: { countedQuantity: "", reason: "", adjustmentDate: todayYmdDubai() },
	});

	// A fresh form every time the dialog opens (and for each item), so it never shows the previous count
	useEffect(() => {
		if (open) {
			form.reset({ countedQuantity: "", reason: "", adjustmentDate: todayYmdDubai() });
			setError(null);
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open, item?.id]);

	const counted = useWatch({ control: form.control, name: "countedQuantity" });
	const countedNumber = counted.trim() === "" ? NaN : Number(counted);
	const hasCount = Number.isFinite(countedNumber) && countedNumber >= 0;
	const difference = item && hasCount ? countedNumber - item.quantity : null;
	const signedDiff = (d: number) => `${d > 0 ? "+" : d < 0 ? "-" : ""}${formatQty(Math.abs(d), unit)}`;

	const onSubmit = async (values: AdjustmentFormValues) => {
		if (!item) return;
		setSaving(true);
		setError(null);
		try {
			const result = await adjustInventoryStock({
				itemId: item.id,
				expectedQuantity: item.quantity,
				countedQuantity: values.countedQuantity,
				reason: values.reason,
				adjustmentDate: values.adjustmentDate,
			});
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
						<Scale className='h-5 w-5' />
						Adjust stock
					</DialogTitle>
					<DialogDescription>
						{item ? (
							<>
								Count <strong>{item.itemName}</strong> and enter what is actually there. The system quantity is replaced and the adjustment is logged.
							</>
						) : (
							"Enter the counted quantity."
						)}
					</DialogDescription>
				</DialogHeader>

				{item && (
					<Form {...form}>
						<form onSubmit={form.handleSubmit(onSubmit)} className='space-y-4'>
							<div className='rounded-md border bg-gray-50 p-3 text-sm'>
								<div className='flex flex-wrap items-center gap-x-3 gap-y-1'>
									<span>
										System quantity: <strong>{formatQty(item.quantity, unit)}</strong>
									</span>
									<ArrowRight className='h-4 w-4 text-gray-400' />
									<span>
										Counted: <strong>{hasCount ? formatQty(countedNumber, unit) : "-"}</strong>
									</span>
								</div>
								<div className='mt-1'>
									Difference:{" "}
									{difference === null ? (
										<span className='text-gray-400'>-</span>
									) : Math.abs(difference) <= QTY_EPSILON ? (
										<span className='text-gray-600'>none (same as the system)</span>
									) : (
										<strong className={difference > 0 ? "text-green-700" : "text-red-700"}>{signedDiff(difference)}</strong>
									)}
								</div>
							</div>

							<FormField
								control={form.control}
								name='countedQuantity'
								render={({ field }) => (
									<FormItem>
										<FormLabel>
											Counted quantity ({unitLabel(unit)}) <span className='text-red-500'>*</span>
										</FormLabel>
										<FormControl>
											<Input type='number' inputMode='decimal' min='0' step={qtyStep(unit)} placeholder='The quantity you actually counted' disabled={saving} autoFocus {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>

							<FormField
								control={form.control}
								name='reason'
								render={({ field }) => (
									<FormItem>
										<FormLabel>
											Reason <span className='text-red-500'>*</span>
										</FormLabel>
										<FormControl>
											<Textarea rows={3} maxLength={MAX_REASON_LENGTH} placeholder='e.g. Stock count found 3 fewer than recorded' disabled={saving} {...field} />
										</FormControl>
										<FormMessage />
									</FormItem>
								)}
							/>

							<FormField
								control={form.control}
								name='adjustmentDate'
								render={({ field }) => (
									<FormItem>
										<FormLabel>
											Adjustment date <span className='text-red-500'>*</span>
										</FormLabel>
										<FormControl>
											<Input type='date' min={EARLIEST_ADJUSTMENT_DATE} max={todayYmdDubai()} disabled={saving} {...field} />
										</FormControl>
										<p className='text-xs text-gray-500'>The day the count was done. Can&apos;t be in the future.</p>
										<FormMessage />
									</FormItem>
								)}
							/>

							{error && <p className='rounded border border-red-200 bg-red-50 p-3 text-sm text-red-600'>{error}</p>}

							<DialogFooter>
								<Button type='button' variant='outline' onClick={() => onOpenChange(false)} disabled={saving}>
									Cancel
								</Button>
								<Button type='submit' disabled={saving}>
									{saving ? (
										<>
											<Loading />
											Saving...
										</>
									) : (
										"Adjust stock"
									)}
								</Button>
							</DialogFooter>
						</form>
					</Form>
				)}
			</DialogContent>
		</Dialog>
	);
}
