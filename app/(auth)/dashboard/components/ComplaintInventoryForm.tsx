"use client";

import React, { useState, useTransition } from "react";
import { useNavRouter } from "@/lib/use-nav-router";
import { Package } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loading } from "@/components/ui/loading";
import { toast } from "@/lib/notify";
import { addComplaintInventoryUsage } from "./actions";
import { allowsDecimals, formatQty, isValidQtyForUnit, qtyStep, QTY_EPSILON, unitLabel } from "@/lib/inventory-units";
import type { EmployeeStockItem } from "@/lib/employee-stock-server";

interface Props {
	complaintId: string;
	employeeId: number;
	/** The technician's own stock, rendered by the complaint page (refreshed by router.refresh() after logging) */
	stock: EmployeeStockItem[];
}

export default function ComplaintInventoryForm({ complaintId, employeeId, stock }: Props) {
	const [selectedInventoryId, setSelectedInventoryId] = useState<number | null>(null);
	const [quantity, setQuantity] = useState<number>(1);
	const [notes, setNotes] = useState("");
	const [isLoading, setIsLoading] = useState(false);
	// After logging, reload the complaint's data in place instead of reloading the browser page.
	const router = useNavRouter();
	const [isRefreshing, startRefresh] = useTransition();

	const selectedItem = stock.find((s) => s.inventory.id === selectedInventoryId);
	const maxQty = selectedItem?.quantity ?? 1;
	const selectedUnit = selectedItem?.inventory.unit;
	const minQty = allowsDecimals(selectedUnit) ? 0.01 : 1;

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!selectedInventoryId) {
			toast.error("Please select an item.");
			return;
		}
		if (quantity < minQty || quantity > maxQty + QTY_EPSILON) {
			toast.error(`Quantity must be between ${minQty} and ${formatQty(maxQty, selectedUnit)}.`);
			return;
		}
		if (!isValidQtyForUnit(quantity, selectedUnit)) {
			toast.error("Quantity must be a whole number for this unit.");
			return;
		}
		setIsLoading(true);
		try {
			const result = await addComplaintInventoryUsage(
				Number(complaintId),
				employeeId,
				selectedInventoryId,
				quantity,
				notes.trim() || undefined
			);
			if (result.success) {
				toast.success(result.message);
				setSelectedInventoryId(null);
				setQuantity(1);
				setNotes("");
				// reloads the page data in place, including the stock above
				startRefresh(() => router.refresh());
			} else {
				toast.error(result.message);
			}
		} catch (error) {
			console.error("Action failed:", error);
			toast.error("Something went wrong. Please try again.");
		} finally {
			setIsLoading(false);
		}
	};

	if (stock.length === 0) {
		return (
			<p className="text-sm text-gray-400 italic py-2">
				You have no items in your personal inventory to log.
			</p>
		);
	}

	return (
		<form onSubmit={handleSubmit} className="space-y-3 mt-3">
			{/* Item selector */}
			<div className="space-y-1">
				<Label className="text-xs font-medium text-gray-600">Select Item</Label>
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
					{stock.map((s) => (
						<button
							key={s.inventory.id}
							type="button"
							onClick={() => {
								setSelectedInventoryId(s.inventory.id);
								setQuantity(1);
							}}
							className={`flex items-center gap-2 px-3 py-2 rounded-md border text-left text-sm transition-colors ${
								selectedInventoryId === s.inventory.id
									? "border-primary bg-primary/5 font-medium"
									: "border-gray-200 hover:border-gray-300 bg-white"
							}`}
						>
							<Package className="w-4 h-4 text-gray-400 shrink-0" />
							<span className="truncate flex-1">{s.inventory.itemName}</span>
							<span className="text-xs text-gray-500 shrink-0">({formatQty(s.quantity, s.inventory.unit)} left)</span>
						</button>
					))}
				</div>
			</div>

			{selectedItem && (
				<>
					{/* Quantity */}
					<div className="space-y-1">
						<Label htmlFor="inv-qty" className="text-xs font-medium text-gray-600">
							Quantity Used in {unitLabel(selectedUnit)} (max {formatQty(maxQty, selectedUnit)})
						</Label>
						<Input
							id="inv-qty"
							type="number"
							min={minQty}
							max={maxQty}
							step={qtyStep(selectedUnit)}
							value={quantity}
							onChange={(e) => setQuantity(Math.min(maxQty, Math.max(minQty, Number(e.target.value))))}
							className="w-32"
						/>
					</div>

					{/* Notes */}
					<div className="space-y-1">
						<Label htmlFor="inv-notes" className="text-xs font-medium text-gray-600">
							Notes (optional)
						</Label>
						<Input
							id="inv-notes"
							type="text"
							placeholder="e.g. replaced faulty unit in bedroom"
							value={notes}
							onChange={(e) => setNotes(e.target.value)}
						/>
					</div>

					<Button type="submit" size="sm" disabled={isLoading || isRefreshing} className="text-white">
						{isLoading || isRefreshing ? <><Loading /> Logging…</> : "Log Items Used"}
					</Button>
				</>
			)}
		</form>
	);
}
