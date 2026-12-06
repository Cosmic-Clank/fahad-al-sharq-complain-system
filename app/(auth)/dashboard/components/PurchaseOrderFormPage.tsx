import React from "react";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { inventoryBasePath } from "@/lib/inventory-paths";
import { ADMIN_ONLY_EDIT_STATUSES, canEditPurchaseOrder } from "@/lib/purchase-orders";
import { getPurchaseOrderDetail, getPurchaseOrderItemOptions } from "./purchase-order-actions";
import { getSupplierOptions } from "./supplier-actions";
import { getReorderLines } from "./low-stock-actions";
import PurchaseOrderForm from "./PurchaseOrderForm";

/** `?items=1,2` (from the Low Stock page) → item ids. */
export function parseItemIds(value: string | undefined): number[] {
	return (value ?? "")
		.split(",")
		.map((s) => Number(s))
		.filter((n) => Number.isInteger(n) && n > 0);
}

/**
 * Loads what the order form needs. With `id`, edits that order; otherwise a new one
 * (optionally for `supplierId`, and pre-filled with reorder lines for `itemIds`).
 */
export default async function PurchaseOrderFormPage({ role, id, supplierId, itemIds }: { role: "admin" | "inventory_manager"; id?: number; supplierId?: number; itemIds?: number[] }) {
	const base = `${inventoryBasePath(role)}/purchase-orders`;

	if (id === undefined) {
		const [suppliers, items, lines] = await Promise.all([getSupplierOptions(), getPurchaseOrderItemOptions(), itemIds?.length ? getReorderLines(itemIds) : Promise.resolve([])]);
		const preset = supplierId && suppliers.some((s) => s.id === supplierId) ? String(supplierId) : "";
		return <PurchaseOrderForm role={role} suppliers={suppliers} items={items} initial={{ supplierId: preset, expectedDate: "", notes: "", lines }} />;
	}

	const po = await getPurchaseOrderDetail(id);
	// The inventory manager edits drafts and undelivered orders; an admin can also edit what was delivered, closed or cancelled
	const adminAfterDelivery = !!po && role === "admin" && ADMIN_ONLY_EDIT_STATUSES.includes(po.status);
	if (!po || !((canEditPurchaseOrder(po.status) && !po.items.some((i) => i.quantityReceived > 0)) || adminAfterDelivery)) {
		return (
			<div className='p-4'>
				<Card className='p-8 text-center text-gray-600'>
					{po ? "This order can no longer be changed." : "Purchase order not found."}{" "}
					<Link href={po ? `${base}/${po.id}` : base} className='text-primary underline'>
						Go back
					</Link>
				</Card>
			</div>
		);
	}

	const [suppliers, items] = await Promise.all([getSupplierOptions(po.supplier.id), getPurchaseOrderItemOptions()]);
	return (
		<PurchaseOrderForm
			role={role}
			poId={po.id}
			poNumberLabel={po.number}
			afterDelivery={adminAfterDelivery ? { frozenLines: po.status === "CLOSED" || po.status === "CANCELLED" } : undefined}
			suppliers={suppliers}
			items={items}
			initial={{
				supplierId: String(po.supplier.id),
				expectedDate: po.expectedDate ?? "",
				notes: po.notes ?? "",
				// lines whose stock item was deleted can't be re-saved; they drop out of the form
				lines: po.items.filter((i) => i.inventoryId !== null).map((i) => ({ inventoryId: String(i.inventoryId), quantity: String(i.quantity), unitPrice: i.unitPrice !== null ? String(i.unitPrice) : "", received: i.quantityReceived })),
			}}
		/>
	);
}
