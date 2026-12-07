import React from "react";
import { cappedNotice } from "@/lib/inventory-export";

/**
 * Shown above a list that was cut to its newest rows (the page never loads an unbounded list).
 * Renders nothing when everything is shown. `hint` says how to reach the rest.
 */
export default function ListCapNotice({ noun, shown, total, hint }: { noun: string; shown: number; total: number; hint?: string }) {
	if (shown >= total) return null;
	return (
		<p className='rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900' data-testid='cap-notice'>
			{cappedNotice(noun, shown, total)} {hint ?? "Use the date filter to narrow the list."}
		</p>
	);
}
