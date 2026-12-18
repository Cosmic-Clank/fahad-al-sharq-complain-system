"use client";

import React, { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FileText, Layers, Plus, Receipt, Trash2 } from "lucide-react";
import PageHeader from "@/components/PageHeader";
import { ItemsCombobox } from "@/components/ItemsCombobox";
import { Button } from "@/components/ui/button";
import { PendingButton } from "@/components/ui/pending-button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/lib/notify";
import { translateMessage } from "@/lib/messages-ar";
import { usePendingAction } from "@/lib/use-pending-action";
import { BILL_MESSAGES, BILL_TYPES, MAX_BILL_BYTES, MAX_RESTOCK_COST } from "@/lib/inventory-bill-rules";
import { shrinkImageIfLarge } from "@/lib/shrink-image";
import { formatQty, isValidQtyForUnit, qtyStep, unitLabel, type UnitRef } from "@/lib/inventory-units";
import { inventoryBasePath } from "@/lib/inventory-paths";
import { MAX_SUPPLIER_NAME } from "@/lib/warehouse-edit";
import { MAX_RESTOCK_LINES, MULTI_RESTOCK_MESSAGES } from "@/lib/multi-restock";
import { computeVat, sumVat, UAE_VAT_RATE, type VatMode, type VatRateChoice } from "@/lib/vat";
import { restockMultipleItems } from "./inventory-actions";
import { VatFields, VatSummary } from "./VatFields";

export interface MultiRestockItem {
	id: number;
	itemName: string;
	itemCode: string | null;
	quantity: number;
	unit: UnitRef;
}

interface Line {
	/** stable React key (lines can be removed from the middle) */
	key: number;
	itemId: string;
	quantity: string;
	amount: string;
}

const aed = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** A typed amount that can be priced: a number above 0 and not absurdly large. */
function amountOf(text: string): number | null {
	if (text.trim() === "") return null;
	const n = Number(text);
	return Number.isFinite(n) && n > 0 && n <= MAX_RESTOCK_COST ? n : null;
}

/**
 * Restock of several items bought on ONE supplier invoice: a line per item (quantity + amount as printed on the invoice),
 * one VAT setting, one supplier, one note and one bill upload for the whole invoice. Posts to `restockMultipleItems`,
 * which writes one restock per line, all sharing the bill. Shared by the admin and inventory manager pages.
 */
export default function MultiRestockForm({ items, role }: { items: MultiRestockItem[]; role: "admin" | "inventory_manager" }) {
	const router = useRouter();
	const action = usePendingAction();
	const busy = action.pending;
	const nextKey = useRef(2);
	const [lines, setLines] = useState<Line[]>([{ key: 1, itemId: "", quantity: "", amount: "" }]);
	const [vatRate, setVatRate] = useState<VatRateChoice>(String(UAE_VAT_RATE) as "5");
	const [vatMode, setVatMode] = useState<VatMode>("INCL");
	const [supplierName, setSupplierName] = useState("");
	const [notes, setNotes] = useState("");
	const [bill, setBill] = useState<File | null>(null);
	const [billError, setBillError] = useState<string | null>(null);
	const [preparingBill, setPreparingBill] = useState(false);
	const [billInputKey, setBillInputKey] = useState(0);
	const [error, setError] = useState<string | null>(null);
	const [saved, setSaved] = useState<string | null>(null);

	const byId = new Map(items.map((i) => [String(i.id), i]));
	const chosen = new Set(lines.map((l) => l.itemId).filter(Boolean));

	const updateLine = (key: number, patch: Partial<Line>) => {
		setError(null);
		setSaved(null);
		setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
	};
	const addLine = () => {
		if (lines.length >= MAX_RESTOCK_LINES) return;
		setLines((ls) => [...ls, { key: nextKey.current++, itemId: "", quantity: "", amount: "" }]);
	};
	const removeLine = (key: number) => setLines((ls) => (ls.length === 1 ? [{ key: nextKey.current++, itemId: "", quantity: "", amount: "" }] : ls.filter((l) => l.key !== key)));

	const onBillChange = async (file: File | undefined) => {
		setBillError(null);
		setSaved(null);
		if (!file) return setBill(null);
		setPreparingBill(true);
		try {
			// Phone photos are often too big: shrink before checking the size
			const prepared = await shrinkImageIfLarge(file);
			if (!BILL_TYPES[prepared.type] || prepared.size > MAX_BILL_BYTES) {
				setBill(null);
				setBillError(BILL_MESSAGES.invalidBill);
				return;
			}
			setBill(prepared);
		} finally {
			setPreparingBill(false);
		}
	};

	// Live Net / VAT / Total per line and for the invoice (the server works the same numbers out again when saving)
	const priced = lines.map((l) => {
		const amount = amountOf(l.amount);
		return amount === null ? null : computeVat(amount, vatMode, Number(vatRate));
	});
	const parts = priced.filter((p): p is NonNullable<typeof p> => p !== null);
	const invoice = sumVat(parts);

	/** First problem with the lines, or the payload to send. */
	const check = (): { message: string } | { payload: { itemId: number; quantity: number; amount: number }[] } => {
		const payload: { itemId: number; quantity: number; amount: number }[] = [];
		for (const l of lines) {
			const item = byId.get(l.itemId);
			if (!item) return { message: MULTI_RESTOCK_MESSAGES.itemRequired };
			const quantity = Number(l.quantity);
			if (l.quantity.trim() === "" || !Number.isFinite(quantity) || quantity <= 0) return { message: MULTI_RESTOCK_MESSAGES.quantityInvalid };
			if (!isValidQtyForUnit(quantity, item.unit)) return { message: `${item.itemName}: Quantity must be a whole number for this unit.` };
			const amount = amountOf(l.amount);
			if (amount === null) return { message: l.amount.trim() !== "" && Number(l.amount) > MAX_RESTOCK_COST ? MULTI_RESTOCK_MESSAGES.totalTooHigh : MULTI_RESTOCK_MESSAGES.amountInvalid };
			payload.push({ itemId: item.id, quantity, amount });
		}
		if (payload.length === 0) return { message: MULTI_RESTOCK_MESSAGES.noLines };
		if (new Set(payload.map((p) => p.itemId)).size !== payload.length) return { message: MULTI_RESTOCK_MESSAGES.duplicateItem };
		if (invoice.gross > MAX_RESTOCK_COST) return { message: MULTI_RESTOCK_MESSAGES.totalTooHigh };
		return { payload };
	};

	const submit = (e: React.FormEvent) => {
		e.preventDefault();
		return action.run(async () => {
			setSaved(null);
			const checked = check();
			if ("message" in checked) {
				setError(translateMessage(checked.message));
				return;
			}
			if (!bill) {
				setBillError(BILL_MESSAGES.billRequired);
				setError(translateMessage(BILL_MESSAGES.billRequired));
				return;
			}
			setError(null);
			const formData = new FormData();
			formData.append("lines", JSON.stringify(checked.payload));
			formData.append("vatRate", vatRate);
			formData.append("vatMode", vatMode);
			formData.append("supplierName", supplierName);
			formData.append("notes", notes);
			formData.append("bill", bill);
			const result = await restockMultipleItems(formData);
			if (!result.success) {
				setError(translateMessage(result.message));
				toast.error(result.message);
				return;
			}
			toast.success(result.message);
			setSaved(translateMessage(result.message));
			// Start a fresh invoice; the VAT choice stays (the next invoice is usually from the same kind of supplier)
			setLines([{ key: nextKey.current++, itemId: "", quantity: "", amount: "" }]);
			setSupplierName("");
			setNotes("");
			setBill(null);
			setBillInputKey((k) => k + 1);
			router.refresh(); // fresh stock figures on the item list
		});
	};

	const base = inventoryBasePath(role);
	const amountLabel = `Amount (AED, ${vatMode === "INCL" ? "incl. VAT" : "excl. VAT"})`;

	return (
		<form onSubmit={submit} className='max-w-4xl mx-auto space-y-3 p-4' noValidate>
			<PageHeader
				icon={Layers}
				title='Restock several items'
				description={
					<>
						Several items from one supplier invoice: one bill upload for all of them. For a single item use{" "}
						<Link href={`${base}/restock/0`} className='underline text-primary'>
							Restock
						</Link>
						.
					</>
				}
			/>

			{/* Lines */}
			<div className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary space-y-3'>
				<div className='flex items-center justify-between gap-2'>
					<h2 className='font-semibold'>
						Items on the invoice <span className='text-red-500'>*</span>
					</h2>
					<span className='text-xs text-gray-500'>
						{lines.length} of {MAX_RESTOCK_LINES} lines
					</span>
				</div>
				<div className='hidden md:grid md:grid-cols-[minmax(0,1fr)_140px_160px_140px_36px] gap-2 text-xs font-medium text-gray-500'>
					<span>Item</span>
					<span>Quantity</span>
					<span>{amountLabel}</span>
					<span className='text-right'>Line total (incl. VAT)</span>
					<span />
				</div>
				{lines.map((l, index) => {
					const item = byId.get(l.itemId);
					// Items already on another line are left out of this line's list: an item may appear only once
					const options = items
						.filter((i) => String(i.id) === l.itemId || !chosen.has(String(i.id)))
						.map((i) => ({ value: String(i.id), label: `${i.itemName}${i.itemCode ? ` (${i.itemCode})` : ""}` }));
					const qty = Number(l.quantity);
					const wholeOnly = item && l.quantity.trim() !== "" && Number.isFinite(qty) && qty > 0 && !isValidQtyForUnit(qty, item.unit);
					const linePrice = priced[index];
					return (
						<div key={l.key} className='grid gap-2 md:grid-cols-[minmax(0,1fr)_140px_160px_140px_36px] items-start border-b md:border-0 pb-3 md:pb-0' data-testid='restock-line'>
							<div className='min-w-0'>
								<ItemsCombobox options={options} value={l.itemId} onChange={(v) => updateLine(l.key, { itemId: v })} placeholder='Search and select an item...' className='font-normal' />
								{item && <span className='mt-1 block text-xs text-gray-500'>In stock: {formatQty(item.quantity, item.unit)}</span>}
							</div>
							<div>
								<div className='relative'>
									<Input
										type='number'
										min='0'
										step={qtyStep(item?.unit)}
										inputMode='decimal'
										value={l.quantity}
										onChange={(e) => updateLine(l.key, { quantity: e.target.value })}
										disabled={busy || !item}
										placeholder='Qty'
										aria-label={`Quantity, line ${index + 1}`}
										className='pr-12'
									/>
									{item && <span className='absolute right-3 top-1/2 -translate-y-1/2 text-xs text-gray-500'>{unitLabel(item.unit)}</span>}
								</div>
								{wholeOnly && <span className='mt-1 block text-xs text-red-600'>Whole numbers only</span>}
							</div>
							<Input
								type='number'
								min='0'
								step='0.01'
								inputMode='decimal'
								value={l.amount}
								onChange={(e) => updateLine(l.key, { amount: e.target.value })}
								disabled={busy || !item}
								placeholder='As on the invoice'
								aria-label={`${amountLabel}, line ${index + 1}`}
							/>
							<div className='text-right text-sm md:pt-2' data-testid='line-total'>
								<span className='md:hidden text-xs text-gray-500'>Line total (incl. VAT): </span>
								{linePrice ? aed(linePrice.gross) : <span className='text-gray-400'>-</span>}
							</div>
							<Button type='button' variant='ghost' size='icon' onClick={() => removeLine(l.key)} disabled={busy} aria-label={`Remove line ${index + 1}`} title='Remove this line' className='text-red-600 hover:text-red-700'>
								<Trash2 className='h-4 w-4' />
							</Button>
						</div>
					);
				})}
				<Button type='button' variant='outline' size='sm' onClick={addLine} disabled={busy || lines.length >= MAX_RESTOCK_LINES} className='gap-1' data-testid='add-line'>
					<Plus className='h-4 w-4' /> Add item
				</Button>
			</div>

			{/* VAT + running totals */}
			<div className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary space-y-2'>
				<h2 className='font-semibold'>VAT and invoice total</h2>
				<p className='text-xs text-gray-500'>One VAT setting for the whole invoice. Compare the total below with the total printed on the invoice.</p>
				<VatFields idPrefix='multi-restock' rate={vatRate} mode={vatMode} onRateChange={setVatRate} onModeChange={setVatMode} disabled={busy} />
				<VatSummary breakdown={parts.length > 0 ? { rate: Number(vatRate), ...invoice } : null} label='Invoice total' />
			</div>

			{/* Bill */}
			<div className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary space-y-2'>
				<label htmlFor='multi-restock-bill' className='text-sm font-medium flex items-center gap-1'>
					<Receipt className='h-4 w-4' /> Invoice / bill <span className='text-red-500'>*</span>
				</label>
				<Input key={billInputKey} id='multi-restock-bill' type='file' accept='image/jpeg,image/png,application/pdf' onChange={(e) => onBillChange(e.target.files?.[0])} disabled={busy} className='cursor-pointer' />
				<p className='text-xs text-gray-500'>Photo or PDF of the supplier&apos;s invoice, uploaded once for all the items above (large photos are shrunk automatically).</p>
				{bill && (
					<p className='text-xs text-green-700 flex items-center gap-1'>
						<FileText className='h-3.5 w-3.5' /> {bill.name} ({(bill.size / 1024 / 1024).toFixed(2)} MB)
					</p>
				)}
				{billError && <p className='text-sm text-red-500'>{translateMessage(billError)}</p>}
			</div>

			{/* Supplier + note */}
			<div className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary grid gap-3 sm:grid-cols-2'>
				<div className='space-y-1'>
					<label htmlFor='multi-restock-supplier' className='text-sm font-medium'>
						Supplier (optional)
					</label>
					<Input id='multi-restock-supplier' value={supplierName} onChange={(e) => setSupplierName(e.target.value)} maxLength={MAX_SUPPLIER_NAME} placeholder='Who you bought it from' disabled={busy} />
				</div>
				<div className='space-y-1'>
					<label htmlFor='multi-restock-notes' className='text-sm font-medium'>
						Notes (optional)
					</label>
					<Textarea id='multi-restock-notes' rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder='Invoice number, anything about this delivery…' disabled={busy} />
				</div>
			</div>

			{error && (
				<p className='text-red-500 text-sm bg-red-50 border border-red-200 rounded p-3' data-testid='multi-restock-error'>
					{error}
				</p>
			)}
			{saved && (
				<p className='text-green-700 text-sm bg-green-50 border border-green-200 rounded p-3' data-testid='multi-restock-saved'>
					{saved}{" "}
					<Link href={`${base}/restock-costs`} className='underline font-medium'>
						View restock costs
					</Link>
				</p>
			)}

			<div className='flex flex-wrap items-center justify-between gap-3 p-4 bg-white rounded-sm border'>
				<span className='font-semibold' data-testid='invoice-total'>
					Invoice total (incl. VAT): AED {aed(invoice.gross)}
				</span>
				<PendingButton type='submit' pending={busy} disabled={preparingBill} pendingText='Adding stock...' className='gap-2'>
					<Plus className='h-4 w-4' />
					Add {lines.length} {lines.length === 1 ? "item" : "items"} to stock
				</PendingButton>
			</div>
		</form>
	);
}
