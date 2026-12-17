"use client";

import PageHeader from "@/components/PageHeader";
import { translateMessage } from "@/lib/messages-ar";
import { zodResolver } from "@hookform/resolvers/zod";
import React, { useState, useEffect } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { z } from "zod";
import { Input } from "@/components/ui/input";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Textarea } from "@/components/ui/textarea";
import { useNavRouter } from "@/lib/use-nav-router";
import { createInventoryRequestBatch, getAvailableInventoryItems } from "./inventory-request-actions";
import { Loading } from "@/components/ui/loading";
import { ItemsCombobox } from "@/components/ItemsCombobox";
import { BuildingsCombobox } from "@/components/BuildingsCombobox";
import { STOCK_LABEL, STOCK_VALUE } from "@/lib/inventory-request-building";
import { Package, Plus, Trash2 } from "lucide-react";
import { formatQty, isValidQtyForUnit, qtyStep, QTY_EPSILON, unitLabel , type UnitRef } from "@/lib/inventory-units";
import { requestShortfall } from "@/lib/inventory-requests";
import { MAX_REQUEST_LINES, requestBatchSchema } from "@/lib/inventory-request-schema";

type RequestFormInput = z.input<typeof requestBatchSchema>;
type RequestFormValues = z.output<typeof requestBatchSchema>;

interface InventoryItem {
	id: number;
	itemName: string;
	itemCode: string | null;
	quantity: number;
	unit: UnitRef;
	imageUrl: string | null;
	unitPrice: number | null;
}

interface RequestInventoryFormProps {
	employeeId: number;
	/** Official building names for the Building dropdown. */
	/** Active buildings: the form shows the name and sends the id */
	buildings: { id: string; name: string }[];
}

const emptyLine = { inventoryId: "", quantity: 1 };

function RequestInventoryForm({ buildings }: RequestInventoryFormProps) {
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [submitError, setSubmitError] = useState<string | null>(null);
	const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);
	const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([]);
	const [lineErrors, setLineErrors] = useState<Record<number, string>>({});
	const [isLoading, setIsLoading] = useState(true);
	const router = useNavRouter();

	const form = useForm<RequestFormInput, unknown, RequestFormValues>({
		resolver: zodResolver(requestBatchSchema),
		defaultValues: {
			buildingId: "",
			location: "",
			technicianName: "",
			reason: "",
			notes: "",
			lines: [{ ...emptyLine }],
		},
	});
	const { fields, append, remove } = useFieldArray({ control: form.control, name: "lines" });
	const watchedLines = form.watch("lines");

	// Fetch available inventory items on mount
	useEffect(() => {
		const fetchItems = async () => {
			setIsLoading(true);
			const items = await getAvailableInventoryItems();
			setInventoryItems(items);
			setIsLoading(false);
		};

		fetchItems();
	}, []);

	const itemOf = (inventoryId: string | undefined) => inventoryItems.find((i) => String(i.id) === inventoryId) ?? null;

	/** Problem with one line (null = fine). */
	const lineProblem = (inventoryId: string | undefined, quantity: unknown): string | null => {
		const item = itemOf(inventoryId);
		if (!item) return null;
		const q = Number(quantity);
		if (!Number.isFinite(q) || q <= 0) return "Quantity must be greater than 0";
		if (!isValidQtyForUnit(q, item.unit)) return "Quantity must be a whole number for this unit.";
		return null;
	};

	const setLineError = (index: number, message: string | null) =>
		setLineErrors((prev) => {
			const next = { ...prev };
			if (message) next[index] = message;
			else delete next[index];
			return next;
		});

	const onSubmit = async (values: RequestFormValues) => {
		// Final per-line validation
		const problems: Record<number, string> = {};
		values.lines.forEach((l, i) => {
			const p = lineProblem(l.inventoryId, l.quantity);
			if (p) problems[i] = p;
		});
		setLineErrors(problems);
		if (Object.keys(problems).length > 0) {
			setSubmitError("Please fix the items marked in red.");
			return;
		}

		setIsSubmitting(true);
		setSubmitError(null);
		setSubmitSuccess(null);

		let leaving = false;
		try {
			const res = await createInventoryRequestBatch(values);

			if (res.success) {
				leaving = true; // stay pending until the page changes, so the request cannot be sent twice
				setSubmitSuccess(translateMessage(res.message));
				// Reset form
				form.reset();
				setLineErrors({});
				// Redirect after 2 seconds
				setTimeout(() => {
					router.push("/dashboard/employee/inventory");
				}, 2000);
			} else {
				setSubmitError(translateMessage(res.message || "Failed to create inventory request"));
			}
		} catch (err) {
			console.error("Error submitting form:", err);
			setSubmitError("An unexpected error occurred. Please try again.");
		} finally {
			if (!leaving) setIsSubmitting(false);
		}
	};

	if (isLoading) {
		return (
			<div className="flex items-center justify-center min-h-[400px]">
				<Loading />
			</div>
		);
	}

	const buildingOptions = [...buildings.map((b) => ({ value: b.id, label: b.name })), { value: STOCK_VALUE, label: STOCK_LABEL }];

	const optionsFor = (index: number) => {
		// an item can only be on one line: hide the ones chosen on other lines
		const taken = new Set(watchedLines.filter((_, i) => i !== index).map((l) => l.inventoryId).filter(Boolean));
		return inventoryItems
			.filter((item) => !taken.has(String(item.id)))
			.map((item) => ({
				value: String(item.id),
				label: `${item.itemName}${item.itemCode ? ` (${item.itemCode})` : ""} - ${item.quantity > QTY_EPSILON ? `${formatQty(item.quantity, item.unit)} available` : `out of stock (${formatQty(0, item.unit)})`}`,
			}));
	};

	const hasItem = watchedLines.some((l) => l.inventoryId);

	return (
		<Form {...form}>
			<form onSubmit={form.handleSubmit(onSubmit)} className='max-w-2xl mx-auto space-y-3 p-4'>
				<PageHeader
					icon={Plus}
					title='Request Inventory Items'
					description='Pick the building and flat once, then add every item you need for it. An inventory manager will review and approve your request.'
				/>

				{/* Building, drives the Usage by Building report */}
				<FormField
					control={form.control}
					name='buildingId'
					render={({ field }) => (
						<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary'>
							<FormLabel>
								Building <span className='text-red-500'>*</span>
							</FormLabel>
							<FormControl>
								<BuildingsCombobox options={buildingOptions} value={field.value} onChange={field.onChange} placeholder='Select the building these items are for...' />
							</FormControl>
							<p className='text-xs text-gray-500 mt-1'>Choose &quot;{STOCK_LABEL}&quot; when the items go to a technician&apos;s stock rather than a specific building.</p>
							<FormMessage />
						</FormItem>
					)}
				/>

				<div className='grid gap-3 sm:grid-cols-2'>
					<FormField
						control={form.control}
						name='location'
						render={({ field }) => (
							<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary'>
								<FormLabel>Flat / Room (Optional)</FormLabel>
								<FormControl>
									<Input placeholder='e.g. 210, PUMP ROOM' {...field} disabled={isSubmitting} />
								</FormControl>
								<FormMessage />
							</FormItem>
						)}
					/>
					<FormField
						control={form.control}
						name='technicianName'
						render={({ field }) => (
							<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary'>
								<FormLabel>Technician (Optional)</FormLabel>
								<FormControl>
									<Input placeholder='Who the items are for' {...field} disabled={isSubmitting} />
								</FormControl>
								<FormMessage />
							</FormItem>
						)}
					/>
				</div>

				{/* Item lines */}
				<div className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary space-y-3' data-testid='request-lines'>
					<div className='flex items-center justify-between'>
						<h3 className='font-semibold flex items-center gap-2'>
							<Package className='h-5 w-5 text-primary' />
							Items <span className='text-red-500'>*</span>
						</h3>
						<span className='text-xs text-gray-500'>
							{fields.length} {fields.length === 1 ? "item" : "items"}
						</span>
					</div>

					{fields.map((fieldItem, index) => {
						const line = watchedLines[index];
						const item = itemOf(line?.inventoryId);
						return (
							<div key={fieldItem.id} className='rounded border bg-gray-50 p-3 space-y-2' data-testid='request-line'>
								<div className='flex items-start gap-2'>
									<div className='flex-1 min-w-0 space-y-2'>
										<FormField
											control={form.control}
											name={`lines.${index}.inventoryId`}
											render={({ field }) => (
												<FormItem>
													<FormControl>
														<ItemsCombobox
															options={optionsFor(index)}
															value={field.value}
															onChange={(v) => {
																field.onChange(v);
																form.setValue(`lines.${index}.quantity`, 1);
																setLineError(index, null);
																setSubmitError(null);
															}}
															placeholder='Search and select an item...'
														/>
													</FormControl>
													<FormMessage />
												</FormItem>
											)}
										/>
										<FormField
											control={form.control}
											name={`lines.${index}.quantity`}
											render={({ field }) => (
												<FormItem>
													<FormLabel className='text-xs text-gray-600'>Quantity{item ? ` (${unitLabel(item.unit)})` : ""}</FormLabel>
													<FormControl>
														<Input
															type='number'
															min='0'
															step={qtyStep(item?.unit)}
															placeholder='Enter quantity'
															{...field}
															value={field.value as number | string}
															onChange={(e) => {
																field.onChange(e.target.value === "" ? "" : Number(e.target.value));
																setLineError(index, lineProblem(line?.inventoryId, e.target.value));
															}}
															disabled={isSubmitting || !item}
														/>
													</FormControl>
													{item && <p className='text-xs text-gray-500'>In stock now: {formatQty(item.quantity, item.unit)}</p>}
													{item && requestShortfall(Number(line?.quantity), item.quantity) > 0 && (
														<p className='text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded p-2' data-testid='line-shortage' translate='no'>
															{translateMessage(
																item.quantity > QTY_EPSILON
																	? `Only ${formatQty(item.quantity, item.unit)} in stock now. The request will wait until the item is restocked, then be approved in full.`
																	: "Out of stock now. The request will wait until the item is restocked, then be approved in full.",
															)}
														</p>
													)}
													{lineErrors[index] && <p className='text-xs text-red-600' data-testid='line-error'>{lineErrors[index]}</p>}
													<FormMessage />
												</FormItem>
											)}
										/>
									</div>
									{fields.length > 1 && (
										<Button type='button' variant='ghost' size='icon' className='text-red-600 shrink-0' onClick={() => { remove(index); setLineErrors({}); }} disabled={isSubmitting} aria-label='Remove item'>
											<Trash2 className='h-4 w-4' />
										</Button>
									)}
								</div>
							</div>
						);
					})}

					{fields.length < MAX_REQUEST_LINES && (
						<Button type='button' variant='outline' size='sm' onClick={() => append({ ...emptyLine })} disabled={isSubmitting}>
							<Plus className='h-4 w-4 mr-1' />
							Add another item
						</Button>
					)}
					{form.formState.errors.lines?.root?.message && <p className='text-sm text-red-600'>{form.formState.errors.lines.root.message}</p>}
				</div>

				{/* Reason */}
				<FormField
					control={form.control}
					name='reason'
					render={({ field }) => (
						<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary'>
							<FormLabel>Reason / Details (Optional)</FormLabel>
							<FormControl>
								<Textarea
									placeholder='Explain why you need these items...'
									{...field}
									disabled={isSubmitting || !hasItem}
									rows={3}
								/>
							</FormControl>
							<p className='text-xs text-gray-500 mt-1'>
								{(field.value ?? "").length}/500 characters
							</p>
							<FormMessage />
						</FormItem>
					)}
				/>

				{/* Notes */}
				<FormField
					control={form.control}
					name='notes'
					render={({ field }) => (
						<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary'>
							<FormLabel>Additional Notes (Optional)</FormLabel>
							<FormControl>
								<Textarea
									placeholder='Add any additional information...'
									{...field}
									disabled={isSubmitting || !hasItem}
									rows={2}
								/>
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>

				{submitError && <p className='text-red-500 text-sm bg-red-50 border border-red-200 rounded p-3'>{submitError}</p>}
				{submitSuccess && <p className='text-green-600 text-sm bg-green-50 border border-green-200 rounded p-3'>{submitSuccess}</p>}

				<Button type='submit' className='w-full hover:cursor-pointer' disabled={isSubmitting || watchedLines.some((l) => !l.inventoryId)}>
					{isSubmitting ? (
						<>
							<Loading />
							Submitting Request...
						</>
					) : (
						<>
							<Plus className="h-4 w-4 mr-2" />
							{fields.length > 1 ? `Submit Request (${fields.length} items)` : "Submit Request"}
						</>
					)}
				</Button>
			</form>
		</Form>
	);
}

export default RequestInventoryForm;
