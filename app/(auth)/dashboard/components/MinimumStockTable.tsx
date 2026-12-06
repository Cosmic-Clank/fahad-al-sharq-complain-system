"use client";

import * as React from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "@/lib/notify";
import { cn } from "@/lib/utils";
import { formatQty, isValidQtyForUnit, qtyStep, unitLabel } from "@/lib/inventory-units";
import { INVENTORY_ITEM_MESSAGES } from "@/lib/inventory-item-schema";
import { isLowStock } from "@/lib/low-stock-shared";
import { setMinimumStock, type MinimumRow } from "./low-stock-actions";

const FILTERS = [
	{ value: "all", label: "All items" },
	{ value: "unset", label: "No minimum yet" },
	{ value: "set", label: "Minimum set" },
] as const;
type Filter = (typeof FILTERS)[number]["value"];

const toText = (v: number | null) => (v === null ? "" : String(Number(v.toFixed(2))));

/** Every item with an inline "minimum" input; each row saves on its own (button or Enter). */
export default function MinimumStockTable({ rows }: { rows: MinimumRow[] }) {
	const [saved, setSaved] = React.useState<Map<number, number | null>>(() => new Map(rows.map((r) => [r.id, r.minQuantity])));
	const [drafts, setDrafts] = React.useState<Map<number, string>>(() => new Map());
	const [saving, setSaving] = React.useState<Set<number>>(() => new Set());
	const [search, setSearch] = React.useState("");
	const [filter, setFilter] = React.useState<Filter>("all");

	const q = search.trim().toLowerCase();
	const visible = rows.filter((r) => {
		const min = saved.get(r.id) ?? null;
		if (filter === "unset" && min !== null) return false;
		if (filter === "set" && min === null) return false;
		return !q || [r.itemName, r.itemCode, r.category].some((t) => t?.toLowerCase().includes(q));
	});
	const setCount = [...saved.values()].filter((v) => v !== null).length;

	const save = async (row: MinimumRow) => {
		const text = (drafts.get(row.id) ?? toText(saved.get(row.id) ?? null)).trim();
		const value = text === "" ? null : Number(text);
		if (value !== null && (!Number.isFinite(value) || value < 0)) {
			toast.error(INVENTORY_ITEM_MESSAGES.minQuantityInvalid);
			return;
		}
		if (value !== null && !isValidQtyForUnit(value, row.unit)) {
			toast.error(INVENTORY_ITEM_MESSAGES.minQuantityWhole);
			return;
		}
		setSaving((s) => new Set(s).add(row.id));
		try {
			const result = await setMinimumStock(row.id, value);
			if (!result.success) {
				toast.error(result.message);
				return;
			}
			setSaved((m) => new Map(m).set(row.id, result.minQuantity ?? null));
			setDrafts((m) => {
				const next = new Map(m);
				next.delete(row.id);
				return next;
			});
			toast.success(result.message);
		} catch {
			toast.error("Something went wrong. Please try again.");
		} finally {
			setSaving((s) => {
				const next = new Set(s);
				next.delete(row.id);
				return next;
			});
		}
	};

	return (
		<Card className='p-0 overflow-hidden'>
			<div className='flex flex-wrap items-center justify-between gap-2 border-b p-3'>
				<div className='flex flex-wrap items-center gap-2'>
					<Input placeholder='Search items...' value={search} onChange={(e) => setSearch(e.target.value)} className='w-60' />
					{FILTERS.map((f) => (
						<button
							key={f.value}
							type='button'
							onClick={() => setFilter(f.value)}
							className={cn("rounded-full border px-3 py-1 text-sm", f.value === filter ? "bg-primary text-primary-foreground border-primary" : "bg-white hover:bg-gray-50")}>
							{f.label}
						</button>
					))}
				</div>
				<p className='text-sm text-gray-600'>
					<span translate='no'>
						{setCount} / {rows.length}
					</span>{" "}
					items have a minimum. Leave it blank for no alert.
				</p>
			</div>
			<div className='overflow-x-auto'>
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead>Item</TableHead>
							<TableHead className='text-right'>In stock</TableHead>
							<TableHead className='w-64'>Minimum stock level</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{visible.length === 0 ? (
							<TableRow>
								<TableCell colSpan={3} className='text-center text-muted-foreground py-8'>
									No items match.
								</TableCell>
							</TableRow>
						) : (
							visible.map((r) => {
								const min = saved.get(r.id) ?? null;
								const text = drafts.get(r.id) ?? toText(min);
								const dirty = text.trim() !== toText(min);
								const busy = saving.has(r.id);
								const low = isLowStock(r.quantity, min);
								return (
									<TableRow key={r.id}>
										<TableCell>
											<div className='font-medium text-gray-900'>{r.itemName}</div>
											<div className='text-xs text-gray-500'>{[r.itemCode, r.category].filter(Boolean).join(" · ")}</div>
										</TableCell>
										<TableCell className={cn("text-right", low && "font-semibold text-amber-700")}>
											{formatQty(r.quantity, r.unit)}
											{low && <span className='ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800'>Low</span>}
										</TableCell>
										<TableCell>
											<form
												className='flex items-center gap-2'
												onSubmit={(e) => {
													e.preventDefault();
													if (dirty && !busy) save(r);
												}}>
												<div className='relative w-32'>
													<Input
														type='number'
														min='0'
														step={qtyStep(r.unit)}
														inputMode='decimal'
														placeholder='—'
														value={text}
														onChange={(e) => setDrafts((m) => new Map(m).set(r.id, e.target.value))}
														disabled={busy}
														aria-label={`Minimum stock level for ${r.itemName}`}
														className='pr-9'
													/>
													<span className='absolute right-3 top-1/2 -translate-y-1/2 text-xs text-gray-500'>{unitLabel(r.unit)}</span>
												</div>
												{dirty ? (
													<Button type='submit' size='sm' disabled={busy}>
														{busy ? "Saving..." : "Save"}
													</Button>
												) : (
													min !== null && <Check className='h-4 w-4 text-green-600' aria-label='Saved' />
												)}
											</form>
										</TableCell>
									</TableRow>
								);
							})
						)}
					</TableBody>
				</Table>
			</div>
		</Card>
	);
}
