"use client";

import * as React from "react";
import Link from "next/link";
import { useNavRouter } from "@/lib/use-nav-router";
import { ClipboardList, Plus, Trash2 } from "lucide-react";
import { toast } from "@/lib/notify";
import { translateMessage } from "@/lib/messages-ar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Loading } from "@/components/ui/loading";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ItemsCombobox } from "@/components/ItemsCombobox";
import { formatQty, isValidQtyForUnit, qtyStep, unitLabel , type UnitRef } from "@/lib/inventory-units";
import { inventoryBasePath } from "@/lib/inventory-paths";
import { MAX_PO_LINES, PO_MESSAGES } from "@/lib/purchase-orders";
import { WAREHOUSE_EDIT_MESSAGES } from "@/lib/warehouse-edit";
import { createPurchaseOrder, updatePurchaseOrder, type PoInput } from "./purchase-order-actions";
import { SupplierDialog } from "./SuppliersClient";

export interface PoFormItemOption {
	id: number;
	itemName: string;
	itemCode: string | null;
	unit: UnitRef;
	quantity: number;
	unitPrice: number | null;
}

export interface PoFormInitial {
	supplierId: string;
	expectedDate: string;
	notes: string;
	/** `received` > 0 only when an admin edits an order that already had deliveries */
	lines: { inventoryId: string; quantity: string; unitPrice: string; received?: number }[];
}

interface Line {
	key: number;
	inventoryId: string;
	quantity: string;
	unitPrice: string;
	/** Already delivered: the item can't be removed or changed and the quantity can't go below this */
	received: number;
}

const aed = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function PurchaseOrderForm({
	role,
	poId,
	poNumberLabel,
	suppliers: initialSuppliers,
	items,
	initial,
	afterDelivery,
}: {
	role: "admin" | "inventory_manager";
	/** Set when editing an existing order */
	poId?: number;
	poNumberLabel?: string;
	suppliers: { id: number; name: string; isActive: boolean }[];
	items: PoFormItemOption[];
	initial?: PoFormInitial;
	/** Admin editing an order that already had deliveries (or is closed / cancelled). `frozenLines`: only prices, supplier, dates and notes may change */
	afterDelivery?: { frozenLines: boolean };
}) {
	const router = useNavRouter();
	const base = `${inventoryBasePath(role)}/purchase-orders`;
	const nextKey = React.useRef(1);
	const newLine = (inventoryId = "", unitPrice = ""): Line => ({ key: nextKey.current++, inventoryId, quantity: "1", unitPrice, received: 0 });

	const [suppliers, setSuppliers] = React.useState(initialSuppliers);
	const [supplierId, setSupplierId] = React.useState(initial?.supplierId ?? "");
	const [expectedDate, setExpectedDate] = React.useState(initial?.expectedDate ?? "");
	const [notes, setNotes] = React.useState(initial?.notes ?? "");
	const [lines, setLines] = React.useState<Line[]>(() =>
		initial?.lines.length ? initial.lines.map((l) => ({ key: nextKey.current++, ...l, received: l.received ?? 0 })) : [{ key: nextKey.current++, inventoryId: "", quantity: "1", unitPrice: "", received: 0 }]
	);
	const [addingSupplier, setAddingSupplier] = React.useState(false);
	const [saving, setSaving] = React.useState(false);
	const [error, setError] = React.useState<string | null>(null);

	const itemById = React.useMemo(() => new Map(items.map((i) => [String(i.id), i])), [items]);

	const updateLine = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

	const chooseItem = (key: number, inventoryId: string) => {
		const item = itemById.get(inventoryId);
		setLines((ls) =>
			ls.map((l) => {
				if (l.key !== key) return l;
				// Suggest the item's usual price when the line has none yet
				const unitPrice = l.unitPrice === "" && item?.unitPrice != null ? String(item.unitPrice) : l.unitPrice;
				return { ...l, inventoryId, unitPrice };
			})
		);
	};

	const total = lines.reduce((sum, l) => {
		const q = Number(l.quantity);
		const p = Number(l.unitPrice);
		return l.unitPrice !== "" && Number.isFinite(q) && Number.isFinite(p) ? sum + q * p : sum;
	}, 0);

	const save = async () => {
		setError(null);
		if (!supplierId) return setError(PO_MESSAGES.supplierRequired);
		const filled = lines.filter((l) => l.inventoryId);
		if (filled.length === 0) return setError(PO_MESSAGES.itemsRequired);

		const payloadLines: PoInput["items"] = [];
		for (const l of filled) {
			const item = itemById.get(l.inventoryId);
			const quantity = Number(l.quantity);
			if (!Number.isFinite(quantity) || quantity <= 0) return setError(PO_MESSAGES.quantityInvalid);
			if (item && !isValidQtyForUnit(quantity, item.unit)) return setError(PO_MESSAGES.quantityWhole);
			if (l.received > 0 && quantity < l.received) return setError(WAREHOUSE_EDIT_MESSAGES.poReceivedLine);
			let unitPrice: number | null = null;
			if (l.unitPrice.trim() !== "") {
				unitPrice = Number(l.unitPrice);
				if (!Number.isFinite(unitPrice) || unitPrice < 0) return setError(PO_MESSAGES.priceInvalid);
			}
			payloadLines.push({ inventoryId: Number(l.inventoryId), quantity, unitPrice });
		}

		const input: PoInput = { supplierId: Number(supplierId), expectedDate, notes, items: payloadLines };
		setSaving(true);
		try {
			const result = poId ? await updatePurchaseOrder(poId, input) : await createPurchaseOrder(input);
			if (!result.success) {
				setError(result.message);
				return;
			}
			toast.success(result.message);
			const id = poId ?? ("id" in result ? result.id : undefined);
			router.push(id ? `${base}/${id}` : base);
			router.refresh();
		} catch (err) {
			console.error("Saving purchase order failed:", err);
			setError("An unexpected error occurred. Please try again.");
		} finally {
			setSaving(false);
		}
	};

	const chosenIds = new Set(lines.map((l) => l.inventoryId).filter(Boolean));

	return (
		<div className='max-w-4xl mx-auto space-y-3 p-4'>
			<div className='p-6 bg-white rounded-sm border-t-4 border-primary'>
				<div className='flex items-center gap-2'>
					<ClipboardList className='h-6 w-6 text-primary' />
					<h1 className='text-2xl font-bold'>{poId ? `Edit ${poNumberLabel ?? "Purchase Order"}` : "New Purchase Order"}</h1>
				</div>
				<p className='text-gray-600 mt-1'>
					{poId
						? afterDelivery
							? afterDelivery.frozenLines
								? "This order is closed or cancelled: only the supplier, dates, notes and prices can change."
								: "This order already had deliveries. You can change the supplier, dates, notes, prices and quantities (never below what was delivered) and add items. Delivered items can't be removed."
							: "Change the supplier, items or dates. Not possible once anything has been delivered."
						: "It is saved as a draft. Mark it as ordered once you have sent it to the supplier."}
				</p>
			</div>

			{/* Supplier + dates */}
			<Card className='p-6 grid gap-4 sm:grid-cols-2'>
				<div className='grid gap-1.5'>
					<Label>
						Supplier <span className='text-red-500'>*</span>
					</Label>
					<div className='flex gap-2'>
						<Select value={supplierId} onValueChange={setSupplierId} disabled={saving}>
							<SelectTrigger className='flex-1'>
								<SelectValue placeholder='Choose a supplier' />
							</SelectTrigger>
							<SelectContent className='max-h-80'>
								{suppliers.map((s) => (
									<SelectItem key={s.id} value={String(s.id)}>
										{s.name}
										{!s.isActive && " (inactive)"}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
						<Button type='button' variant='outline' size='icon' title='Add a new supplier' onClick={() => setAddingSupplier(true)} disabled={saving}>
							<Plus className='h-4 w-4' />
						</Button>
					</div>
					{suppliers.length === 0 && <p className='text-xs text-gray-500'>No suppliers yet — add one with the + button.</p>}
				</div>
				<div className='grid gap-1.5'>
					<Label htmlFor='po-expected'>Delivery expected by</Label>
					<Input id='po-expected' type='date' value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} disabled={saving} />
				</div>
			</Card>

			{/* Lines */}
			<Card className='p-6 space-y-3'>
				<div className='flex items-center justify-between'>
					<h2 className='font-semibold'>
						Items <span className='text-red-500'>*</span>
					</h2>
					<span className='text-xs text-gray-500'>Prices are optional — leave empty if not agreed yet.</span>
				</div>

				<div className='hidden sm:grid sm:grid-cols-[1fr_120px_140px_110px_40px] gap-2 text-xs font-medium text-gray-500'>
					<span>Item</span>
					<span>Quantity</span>
					<span>Unit price (AED)</span>
					<span className='text-right'>Amount</span>
					<span />
				</div>

				{lines.map((l) => {
					const item = itemById.get(l.inventoryId);
					const amount = l.unitPrice !== "" && Number.isFinite(Number(l.quantity) * Number(l.unitPrice)) ? Number(l.quantity) * Number(l.unitPrice) : null;
					const options = items
						.filter((i) => String(i.id) === l.inventoryId || !chosenIds.has(String(i.id)))
						.map((i) => ({ value: String(i.id), label: `${i.itemName}${i.itemCode ? ` (${i.itemCode})` : ""}` }));
					return (
						<div key={l.key} className='grid gap-2 sm:grid-cols-[1fr_120px_140px_110px_40px] items-start border-b sm:border-0 pb-3 sm:pb-0'>
							<div>
								{l.received > 0 || afterDelivery?.frozenLines ? (
									<p className='text-sm font-medium pt-2'>{item ? `${item.itemName}${item.itemCode ? ` (${item.itemCode})` : ""}` : "Item"}</p>
								) : (
									<ItemsCombobox options={options} value={l.inventoryId} onChange={(v) => chooseItem(l.key, v)} placeholder='Search and select an item...' />
								)}
								{item && <p className='text-xs text-gray-500 mt-1'>In stock: {formatQty(item.quantity, item.unit)}</p>}
								{l.received > 0 && item && <p className='text-xs text-amber-700'>Already delivered: {formatQty(l.received, item.unit)}</p>}
							</div>
							<div className='relative'>
								<Input
									type='number'
									min='0'
									step={qtyStep(item?.unit)}
									inputMode='decimal'
									value={l.quantity}
									onChange={(e) => updateLine(l.key, { quantity: e.target.value })}
									disabled={saving || afterDelivery?.frozenLines}
									aria-label='Quantity'
									className='pr-9'
								/>
								<span className='absolute right-3 top-1/2 -translate-y-1/2 text-xs text-gray-500'>{unitLabel(item?.unit)}</span>
							</div>
							<Input
								type='number'
								min='0'
								step='0.01'
								inputMode='decimal'
								placeholder='—'
								value={l.unitPrice}
								onChange={(e) => updateLine(l.key, { unitPrice: e.target.value })}
								disabled={saving}
								aria-label='Unit price (AED)'
							/>
							<div className='text-right text-sm font-medium pt-2'>{amount !== null ? aed(amount) : <span className='text-gray-400'>—</span>}</div>
							<Button
								type='button'
								variant='ghost'
								size='icon'
								title='Remove item'
								onClick={() => setLines((ls) => (ls.length > 1 ? ls.filter((x) => x.key !== l.key) : [newLine()]))}
								disabled={saving || l.received > 0 || afterDelivery?.frozenLines}>
								<Trash2 className='h-4 w-4 text-gray-500' />
							</Button>
						</div>
					);
				})}

				<div className='flex flex-wrap items-center justify-between gap-2 pt-2'>
					<Button type='button' variant='outline' size='sm' className='gap-1' onClick={() => setLines((ls) => [...ls, newLine()])} disabled={saving || lines.length >= MAX_PO_LINES || afterDelivery?.frozenLines}>
						<Plus className='h-4 w-4' />
						Add item
					</Button>
					<span className='font-semibold'>Total: AED {aed(total)}</span>
				</div>
			</Card>

			<Card className='p-6 grid gap-1.5'>
				<Label htmlFor='po-notes'>Notes for the supplier (optional)</Label>
				<Textarea id='po-notes' rows={3} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder='Delivery address, payment terms, …' disabled={saving} />
				<p className='text-xs text-gray-500'>Printed on the purchase order PDF.</p>
			</Card>

			{error && (
				<p className='text-red-500 text-sm bg-red-50 border border-red-200 rounded p-3' translate='no'>
					{translateMessage(error)}
				</p>
			)}

			<div className='flex justify-end gap-2'>
				<Button asChild variant='outline' disabled={saving}>
					<Link href={poId ? `${base}/${poId}` : base}>Cancel</Link>
				</Button>
				<Button onClick={save} disabled={saving}>
					{saving ? <Loading /> : poId ? "Save Changes" : "Create Draft"}
				</Button>
			</div>

			<SupplierDialog
				supplier={addingSupplier ? "new" : null}
				onClose={() => setAddingSupplier(false)}
				onCreated={(id, name) => {
					setSuppliers((list) => [...list, { id, name, isActive: true }].sort((a, b) => a.name.localeCompare(b.name)));
					setSupplierId(String(id));
				}}
			/>
		</div>
	);
}
