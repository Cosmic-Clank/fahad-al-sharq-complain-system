"use client";
// Feedback for tables whose rows open a page on click (react-data-table-component):
// the clicked row dims with a "progress" cursor until the next page replaces the table,
// so the click visibly registered. Pass `rowStyles` as the table's `conditionalRowStyles`.
import { useEffect, useMemo, useState } from "react";

/** Clear the mark after this long in case the navigation never happens. */
const RESET_MS = 30_000;

export function useOpeningRow<T extends { id: string | number }>() {
	const [openingId, setOpeningId] = useState<string | null>(null);

	useEffect(() => {
		if (openingId === null) return;
		const timer = window.setTimeout(() => setOpeningId(null), RESET_MS);
		return () => window.clearTimeout(timer);
	}, [openingId]);

	const rowStyles = useMemo(
		() => [
			{
				when: (row: T) => openingId !== null && String(row.id) === openingId,
				style: { opacity: 0.55, cursor: "progress", backgroundColor: "#eff6ff" },
			},
		],
		[openingId]
	);

	return { markOpening: (row: T) => setOpeningId(String(row.id)), rowStyles };
}
