"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { FileText, PackageCheck, Receipt } from "lucide-react";
import { toast } from "@/lib/notify";
import { translateMessage } from "@/lib/messages-ar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Loading } from "@/components/ui/loading";
import { BILL_MESSAGES, BILL_TYPES, MAX_BILL_BYTES } from "@/lib/inventory-bill-rules";
import { shrinkImageIfLarge } from "@/lib/shrink-image";
import { formatQty, isValidQtyForUnit, QTY_EPSILON, qtyStep, unitLabel , type UnitRef } from "@/lib/inventory-units";
import { PO_MESSAGES } from "@/lib/purchase-orders";
import { receivePurchaseOrderDelivery } from "./purchase-order-actions";
import { computeVat, sumVat, UAE_VAT_RATE, type VatMode, type VatRateChoice } from "@/lib/vat";
import { VatFields, VatSummary } from "./VatFields";

export interface ReceivableLine {
	id: number;
	itemName: string;
	itemCode: string | null;
	unit: UnitRef;
	remaining: number;
	unitPrice: number | null;
	/** false when the stock item was deleted: the line can't be received */
	itemExists: boolean;
}

interface LineState {
	quantity: string;
	cost: string;
	/** once the cost is typed by hand it no longer follows the quantity */
	costTouched: boolean;
}

const money = (n: number) => String(Math.round(n * 100) / 100);
const aed = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Records what arrived from the supplier: quantity and cost per item, plus the bill. */
export default function ReceiveDeliveryForm({ poId, lines }: { poId: number; lines: ReceivableLine[] }) {
	const router = useRouter();
	const initialState = React.useCallback(
		(): Record<number, LineState> =>
			Object.fromEntries(
				lines.map((l) => {
					const qty = l.itemExists ? l.remaining : 0;
					return [l.id, { quantity: String(qty), cost: l.unitPrice !== null ? money(qty * l.unitPrice) : "", costTouched: false }];
				})
			),
		[lines]
	);
	const [state, setState] = React.useState<Record<number, LineState>>(initialState);
	const [bill, setBill] = React.useState<File | null>(null);
	const [billInputKey, setBillInputKey] = React.useState(0);
	const [notes, setNotes] = React.useState("");
	// VAT of the whole delivery (one bill): 5% or none, and whether the costs typed already include it. The server recalculates.
	const [vatRate, setVatRate] = React.useState<VatRateChoice>(String(UAE_VAT_RATE) as "5");
	const [vatMode, setVatMode] = React.useState<VatMode>("INCL");
	const [saving, setSaving] = React.useState(false);
	const [error, setError] = React.useState<string | null>(null);

	React.useEffect(() => setState(initialState()), [initialState]);

	const setQuantity = (line: ReceivableLine, quantity: string) =>
		setState((s) => {
			const cur = s[line.id];
			const q = Number(quantity);
			const cost = !cur.costTouched && line.unitPrice !== null && Number.isFinite(q) ? money(q * line.unitPrice) : cur.cost;
			return { ...s, [line.id]: { ...cur, quantity, cost } };
		});
	const setCost = (id: number, cost: string) => setState((s) => ({ ...s, [id]: { ...s[id], cost, costTouched: true } }));

	const onBillChange = async (file: File | undefined) => {
		setError(null);
		if (!file) return setBill(null);
		const prepared = await shrinkImageIfLarge(file);
		if (!BILL_TYPES[prepared.type] || prepared.size > MAX_BILL_BYTES) {
			setBill(null);
			setError(BILL_MESSAGES.invalidBill);
			return;
		}
		setBill(prepared);
	};

	const vatParts = lines.flatMap((l) => {
		const st = state[l.id];
		return st && Number(st.quantity) > 0 && st.cost.trim() !== "" && Number.isFinite(Number(st.cost)) && Number(st.cost) >= 0 ? [computeVat(Number(st.cost), vatMode, Number(vatRate))] : [];
	});
	const sum = sumVat(vatParts);

	const submit = async () => {
		setError(null);
		const payload: { lineId: number; quantity: number; cost: number }[] = [];
		for (const l of lines) {
			const st = state[l.id];
			const quantity = Number(st.quantity || 0);
			if (!Number.isFinite(quantity) || quantity < 0) return setError(PO_MESSAGES.quantityInvalid);
			if (quantity === 0) continue;
			if (!l.itemExists) return setError(PO_MESSAGES.lineItemDeleted);
			if (!isValidQtyForUnit(quantity, l.unit)) return setError(PO_MESSAGES.quantityWhole);
			if (quantity > l.remaining + QTY_EPSILON) return setError(PO_MESSAGES.tooMuchReceived);
			const cost = Number(st.cost);
			if (st.cost.trim() === "" || !Number.isFinite(cost) || cost < 0) return setError(PO_MESSAGES.costInvalid);
			payload.push({ lineId: l.id, quantity, cost });
		}
		if (payload.length === 0) return setError(PO_MESSAGES.nothingReceived);
		if (payload.reduce((s, p) => s + p.cost, 0) <= 0) return setError(PO_MESSAGES.costTotalZero);
		if (!bill) return setError(PO_MESSAGES.billRequired);

		const formData = new FormData();
		formData.append("purchaseOrderId", String(poId));
		formData.append("lines", JSON.stringify(payload));
		formData.append("bill", bill);
		formData.append("notes", notes);
		formData.append("vatRate", vatRate);
		formData.append("vatMode", vatMode);

		setSaving(true);
		try {
			const result = await receivePurchaseOrderDelivery(formData);
			if (!result.success) {
				setError(result.message);
				return;
			}
			toast.success(result.message);
			setBill(null);
			setBillInputKey((k) => k + 1);
			setNotes("");
			router.refresh();
		} catch (err) {
			console.error("Receiving delivery failed:", err);
			setError("An unexpected error occurred. Please try again.");
		} finally {
			setSaving(false);
		}
	};

	return (
		<Card className='p-0 overflow-hidden border-l-4 border-l-green-600'>
			<div className='px-4 py-3 bg-green-50 border-b flex items-center gap-2'>
				<PackageCheck className='h-5 w-5 text-green-700' />
				<span className='font-semibold'>Receive a delivery</span>
				<span className='text-xs text-gray-600'>Adds the stock and records the cost and bill (shown in Restock Costs).</span>
			</div>
			<div className='p-4 space-y-3'>
				<div className='hidden sm:grid sm:grid-cols-[1fr_110px_150px_150px] gap-2 text-xs font-medium text-gray-500'>
					<span>Item</span>
					<span className='text-right'>Still due</span>
					<span>Received now</span>
					<span>Cost (AED, {vatMode === "INCL" ? "incl. VAT" : "excl. VAT"})</span>
				</div>
				{lines.map((l) => {
					const st = state[l.id] ?? { quantity: "0", cost: "", costTouched: false };
					return (
						<div key={l.id} className='grid gap-2 sm:grid-cols-[1fr_110px_150px_150px] items-center border-b sm:border-0 pb-2 sm:pb-0'>
							<div>
								<span className='font-medium'>{l.itemName}</span>
								{l.itemCode && <span className='text-xs text-gray-500'> ({l.itemCode})</span>}
								{!l.itemExists && <span className='block text-xs text-red-600'>Item deleted from inventory. It can&apos;t be received.</span>}
							</div>
							<div className='text-right text-sm'>{formatQty(l.remaining, l.unit)}</div>
							<div className='relative'>
								<Input
									type='number'
									min='0'
									step={qtyStep(l.unit)}
									inputMode='decimal'
									value={st.quantity}
									onChange={(e) => setQuantity(l, e.target.value)}
									disabled={saving || !l.itemExists}
									aria-label={`Quantity received: ${l.itemName}`}
									className='pr-9'
								/>
								<span className='absolute right-3 top-1/2 -translate-y-1/2 text-xs text-gray-500'>{unitLabel(l.unit)}</span>
							</div>
							<Input
								type='number'
								min='0'
								step='0.01'
								inputMode='decimal'
								value={st.cost}
								onChange={(e) => setCost(l.id, e.target.value)}
								placeholder={l.unitPrice === null ? "As on the bill" : undefined}
								disabled={saving || !l.itemExists}
								aria-label={`Cost: ${l.itemName}`}
							/>
						</div>
					);
				})}
				<p className='text-xs text-gray-500'>Set &ldquo;Received now&rdquo; to 0 for items that didn&apos;t come in this delivery.</p>

				<div className='space-y-2 pt-2'>
					<VatFields idPrefix='delivery' rate={vatRate} mode={vatMode} onRateChange={setVatRate} onModeChange={setVatMode} disabled={saving} />
					<VatSummary breakdown={vatParts.length > 0 ? { rate: Number(vatRate), ...sum } : null} label='Delivery total' />
				</div>
				<div className='grid gap-3 sm:grid-cols-2 pt-2'>
					<div className='space-y-1'>
						<label htmlFor='delivery-bill' className='text-sm font-medium flex items-center gap-1'>
							<Receipt className='h-4 w-4' /> Bill <span className='text-red-500'>*</span>
						</label>
						<Input
							key={billInputKey}
							id='delivery-bill'
							type='file'
							accept='image/jpeg,image/png,application/pdf'
							onChange={(e) => onBillChange(e.target.files?.[0])}
							disabled={saving}
							className='cursor-pointer'
						/>
						{bill && (
							<p className='text-xs text-green-700 flex items-center gap-1'>
								<FileText className='h-3.5 w-3.5' /> {bill.name} ({(bill.size / 1024 / 1024).toFixed(2)} MB)
							</p>
						)}
					</div>
					<div className='space-y-1'>
						<label htmlFor='delivery-notes' className='text-sm font-medium'>
							Notes (optional)
						</label>
						<Textarea id='delivery-notes' rows={2} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder='Delivery note number, damaged items, …' disabled={saving} />
					</div>
				</div>

				{error && (
					<p className='text-red-500 text-sm bg-red-50 border border-red-200 rounded p-3' translate='no'>
						{translateMessage(error)}
					</p>
				)}

				<div className='flex flex-wrap items-center justify-between gap-2'>
					<span className='font-semibold'>Delivery total (incl. VAT): AED {aed(sum.gross)}</span>
					<Button onClick={submit} disabled={saving} className='gap-2 bg-green-700 hover:bg-green-800'>
						{saving ? (
							<>
								<Loading /> Saving...
							</>
						) : (
							<>
								<PackageCheck className='h-4 w-4' /> Receive &amp; Add to Stock
							</>
						)}
					</Button>
				</div>
			</div>
		</Card>
	);
}
