import React from "react";
import Link from "next/link";
import { formatQty, type UnitSource } from "@/lib/inventory-units";
import { formatDubaiDateTime } from "@/lib/dubai-time";
import { inventoryItemPath, inventoryTransactionsPath } from "@/lib/inventory-paths";

type Movement = { id: number; quantity: number; createdAt: Date | string };

/**
 * "Stock movement: -5 pcs · 7 Dec 2026 10:12 · Item history · Transactions" for an approved request, linking back to the
 * item's history (at that very row) and to the Transactions list filtered to this request. Shows nothing when the request
 * has no linked movement (pending, rejected, or approved before requests were linked to the history).
 * `item` is the request's inventory row (id + unit info, for printing the quantity).
 */
export default function RequestMovements({ movements, requestId, item, role }: { movements: Movement[] | undefined; requestId: number; item: { id: number } & UnitSource; role?: string }) {
	if (!movements || movements.length === 0) return null;
	return (
		<div className='space-y-0.5 text-xs' data-testid='request-movements'>
			{movements.map((m) => (
				<p key={m.id} className='text-gray-600'>
					<span className='font-medium'>Stock movement:</span> -{formatQty(m.quantity, item)} · {formatDubaiDateTime(new Date(m.createdAt))}
					{" · "}
					<Link href={`${inventoryItemPath(role, item.id)}#txn-${m.id}`} className='font-medium text-blue-700 underline'>Item history</Link>
					{" · "}
					<Link href={inventoryTransactionsPath(role, requestId)} className='font-medium text-blue-700 underline'>Transactions</Link>
				</p>
			))}
		</div>
	);
}
