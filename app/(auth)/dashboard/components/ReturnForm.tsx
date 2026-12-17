"use client";

import PageHeader from "@/components/PageHeader";
import React, { useMemo, useState } from "react";
import { useNavRouter } from "@/lib/use-nav-router";
import { Package, Plus, Trash2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PendingButton } from "@/components/ui/pending-button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ItemsCombobox } from "@/components/ItemsCombobox";
import { toast } from "@/lib/notify";
import { translateMessage } from "@/lib/messages-ar";
import { allowsDecimals, formatQty, isValidQtyForUnit, qtyStep, QTY_EPSILON, unitLabel, type UnitRef } from "@/lib/inventory-units";
import { MAX_RETURN_LINES, MAX_RETURN_NOTE_LENGTH, RETURN_MESSAGES } from "@/lib/inventory-return";
import { createInventoryReturn, recordDirectInventoryReturn } from "./inventory-return-actions";

export interface ReturnableItem {
	inventoryId: number;
	itemName: string;
	itemCode: string | null;
	unit: UnitRef;
	/** How much can still be returned (a technician: what they hold minus their other pending returns) */
	available: number;
}

export interface ReturnTechnician {
	id: number;
	name: string;
	items: ReturnableItem[];
}

interface Line {
	inventoryId: string;
	quantity: string;
}

const emptyLine: Line = { inventoryId: "", quantity: "" };

/**
 * One form for both ways to return stock to the warehouse:
 *  - `mode="technician"`: a technician sends a return for their own stock (becomes a pending return);
 *  - `mode="direct"`: admin / inventory manager records a return at the counter for a chosen technician (received at once).
 */
export function ReturnForm({ mode, technicians, doneHref }: { mode: "technician" | "direct"; technicians: ReturnTechnician[]; doneHref: string }) {
	const router = useNavRouter();
	const [technicianId, setTechnicianId] = useState<string>(mode === "technician" && technicians[0] ? String(technicians[0].id) : "");
	const [lines, setLines] = useState<Line[]>([{ ...emptyLine }]);
	const [note, setNote] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [lineErrors, setLineErrors] = useState<Record<number, string>>({});

	const technician = technicians.find((t) => String(t.id) === technicianId) ?? null;
	const items = useMemo(() => technician?.items ?? [], [technician]);
	const itemOf = (id: string) => items.find((i) => String(i.inventoryId) === id) ?? null;

	const setLine = (index: number, patch: Partial<Line>) => setLines((prev) => prev.map((l, i) => (i === index ? { ...l, ...patch } : l)));

	const problemOf = (line: Line): string | null => {
		const item = itemOf(line.inventoryId);
		if (!item) return null;
		const q = Number(line.quantity);
		if (line.quantity === "" || !Number.isFinite(q) || q <= 0) return RETURN_MESSAGES.quantityPositive;
		if (q > item.available + QTY_EPSILON) return `Cannot return more than ${formatQty(item.available, item.unit)} available`;
		if (!isValidQtyForUnit(q, item.unit)) return RETURN_MESSAGES.wholeNumber;
		return null;
	};

	const optionsFor = (index: number) => {
		const taken = new Set(lines.filter((_, i) => i !== index).map((l) => l.inventoryId).filter(Boolean));
		return items
			.filter((i) => !taken.has(String(i.inventoryId)))
			.map((i) => ({ value: String(i.inventoryId), label: `${i.itemName}${i.itemCode ? ` (${i.itemCode})` : ""} - ${formatQty(i.available, i.unit)}` }));
	};

	const submit = async (e: React.FormEvent) => {
		e.preventDefault();
		const problems: Record<number, string> = {};
		lines.forEach((l, i) => {
			const p = !l.inventoryId ? RETURN_MESSAGES.selectItem : problemOf(l);
			if (p) problems[i] = p;
		});
		setLineErrors(problems);
		if (mode === "direct" && !technician) return setError(RETURN_MESSAGES.chooseTechnician);
		if (Object.keys(problems).length > 0) return setError("Please fix the items marked in red.");
		setError(null);
		setBusy(true);
		let leaving = false;
		try {
			const payload = { reason: note, lines: lines.map((l) => ({ inventoryId: Number(l.inventoryId), quantity: Number(l.quantity) })) };
			const res = mode === "direct" ? await recordDirectInventoryReturn({ ...payload, employeeId: technician!.id }) : await createInventoryReturn(payload);
			if (res.success) {
				toast.success(res.message);
				leaving = true; // stay pending while the page changes, so a second click cannot record the return twice
				router.push(doneHref);
				router.refresh();
			} else {
				setError(translateMessage(res.message));
				toast.error(res.message);
			}
		} catch (err) {
			console.error("Error submitting return:", err);
			setError(translateMessage("Something went wrong. Please try again."));
		} finally {
			if (!leaving) setBusy(false);
		}
	};

	const nothingToReturn = mode === "technician" && items.length === 0;

	return (
		<form onSubmit={submit} className='max-w-2xl mx-auto space-y-3 p-4' data-testid='return-form'>
			<PageHeader
				icon={Undo2}
				title={mode === "direct" ? "Record a Return" : "Return Items to the Warehouse"}
				description={
					mode === "direct"
						? "Items a technician handed back at the counter. Their stock goes down and the warehouse stock goes up as soon as you save."
						: "Pick the items from your own stock that you are handing back. Your stock changes once the warehouse confirms it has received them."
				}
			/>

			{mode === "direct" && (
				<div className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary space-y-1'>
					<label className='text-sm font-medium'>
						Technician <span className='text-red-500'>*</span>
					</label>
					<ItemsCombobox
						options={technicians.map((t) => ({ value: String(t.id), label: `${t.name} - ${t.items.length} ${t.items.length === 1 ? "item" : "items"} in stock` }))}
						value={technicianId}
						onChange={(v) => {
							setTechnicianId(v);
							setLines([{ ...emptyLine }]);
							setLineErrors({});
							setError(null);
						}}
						placeholder='Select the technician...'
					/>
					{technicians.length === 0 && <p className='text-xs text-gray-500'>No technician currently holds any stock.</p>}
				</div>
			)}

			{nothingToReturn ? (
				<div className='p-6 bg-white rounded-sm border text-center text-gray-500'>{translateMessage("There is nothing in your stock to return.")}</div>
			) : (
				<div className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary space-y-3' data-testid='return-lines'>
					<div className='flex items-center justify-between'>
						<h3 className='font-semibold flex items-center gap-2'>
							<Package className='h-5 w-5 text-primary' />
							Items <span className='text-red-500'>*</span>
						</h3>
						<span className='text-xs text-gray-500'>
							{lines.length} {lines.length === 1 ? "item" : "items"}
						</span>
					</div>

					{lines.map((line, index) => {
						const item = itemOf(line.inventoryId);
						return (
							<div key={index} className='rounded border bg-gray-50 p-3 space-y-2' data-testid='return-line'>
								<div className='flex items-start gap-2'>
									<div className='flex-1 min-w-0 space-y-2'>
										<ItemsCombobox
											options={optionsFor(index)}
											value={line.inventoryId}
											onChange={(v) => {
												const picked = itemOf(v);
												setLine(index, { inventoryId: v, quantity: picked && !allowsDecimals(picked.unit) ? "1" : "" });
												setLineErrors((prev) => ({ ...prev, [index]: "" }));
												setError(null);
											}}
											placeholder={mode === "direct" && !technician ? "Choose the technician first..." : "Search and select an item..."}
										/>
										<div>
											<label className='text-xs text-gray-600'>Quantity{item ? ` (${unitLabel(item.unit)})` : ""}</label>
											<Input
												type='number'
												min='0'
												step={qtyStep(item?.unit)}
												max={item?.available}
												placeholder='Enter quantity'
												value={line.quantity}
												onChange={(e) => {
													setLine(index, { quantity: e.target.value });
													setLineErrors((prev) => ({ ...prev, [index]: problemOf({ ...line, quantity: e.target.value }) ?? "" }));
												}}
												disabled={busy || !item}
											/>
											{item && <p className='text-xs text-gray-500 mt-1'>You can return up to {formatQty(item.available, item.unit)}</p>}
											{lineErrors[index] && (
												<p className='text-xs text-red-600' data-testid='line-error'>
													{translateMessage(lineErrors[index])}
												</p>
											)}
										</div>
									</div>
									{lines.length > 1 && (
										<Button
											type='button'
											variant='ghost'
											size='icon'
											className='text-red-600 shrink-0'
											onClick={() => {
												setLines((prev) => prev.filter((_, i) => i !== index));
												setLineErrors({});
											}}
											disabled={busy}
											aria-label='Remove item'>
											<Trash2 className='h-4 w-4' />
										</Button>
									)}
								</div>
							</div>
						);
					})}

					{lines.length < MAX_RETURN_LINES && (
						<Button type='button' variant='outline' size='sm' onClick={() => setLines((prev) => [...prev, { ...emptyLine }])} disabled={busy || lines.length >= items.length}>
							<Plus className='h-4 w-4 mr-1' />
							Add another item
						</Button>
					)}
				</div>
			)}

			<div className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary space-y-1'>
				<label className='text-sm font-medium'>Note (Optional)</label>
				<Textarea placeholder='Why are you returning these items? (e.g. not needed, wrong size, damaged)' value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={MAX_RETURN_NOTE_LENGTH} disabled={busy} />
				<p className='text-xs text-gray-500'>
					{note.length}/{MAX_RETURN_NOTE_LENGTH} characters
				</p>
			</div>

			{error && <p className='text-red-500 text-sm bg-red-50 border border-red-200 rounded p-3'>{error}</p>}

			<PendingButton type='submit' className='w-full' pending={busy} disabled={nothingToReturn || lines.some((l) => !l.inventoryId)}>
				<Undo2 className='h-4 w-4 mr-2' />
				{mode === "direct" ? "Record Return" : "Send Return"}
			</PendingButton>
		</form>
	);
}
