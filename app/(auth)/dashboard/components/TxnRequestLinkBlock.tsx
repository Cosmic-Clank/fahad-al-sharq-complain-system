import React from "react";
import Link from "next/link";
import { inventoryRequestLink } from "@/lib/inventory-paths";
import { requestDetailText, requestRefText, type TxnRequestLink } from "@/lib/inventory-transactions";

/**
 * "Request #12 (group #3)" (a link to that request) with building / flat / technician / reason / approver under it.
 * Shown on a stock movement that was caused by an approved request. Works in server and client components.
 * `role` is "admin" or "inventory_manager" (the link goes to that role's requests page).
 */
export default function TxnRequestLinkBlock({ link, role }: { link: TxnRequestLink; role?: string }) {
	const details = requestDetailText(link);
	return (
		<div className='mt-1 text-xs' data-testid='txn-request-link'>
			<Link href={inventoryRequestLink(role, link.id)} className='font-medium text-blue-700 underline hover:text-blue-900'>
				{requestRefText(link)}
			</Link>
			{details && <p className='text-gray-500'>{details}</p>}
		</div>
	);
}
