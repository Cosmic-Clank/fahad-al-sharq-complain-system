"use client";

import React from "react";
import DownloadPdfButton from "@/app/(auth)/dashboard/admin/hr/components/DownloadPdfButton";
import type { InventoryExportInput } from "@/lib/inventory-export";
import { exportInventoryList } from "./inventory-export-actions";

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type InventoryExportRequest = DistributiveOmit<InventoryExportInput, "format">;

/**
 * "Download PDF" + "Download Excel" for an inventory list. `request` carries the page's current filters
 * (search, group, type, status tab, date range); the export holds every matching row, not just what is on screen.
 */
export default function InventoryExportButtons({ request, pdfOnly = false }: { request: InventoryExportRequest; pdfOnly?: boolean }) {
	return (
		<div className='flex flex-wrap items-center gap-2' data-testid='export-buttons'>
			<DownloadPdfButton label='Download PDF' getPdf={() => exportInventoryList({ ...request, format: "pdf" } as InventoryExportInput)} />
			{!pdfOnly && <DownloadPdfButton label='Download Excel' getPdf={() => exportInventoryList({ ...request, format: "xlsx" } as InventoryExportInput)} />}
		</div>
	);
}
