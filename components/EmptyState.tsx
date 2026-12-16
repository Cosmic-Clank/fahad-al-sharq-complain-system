import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { TableCell, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

/**
 * Empty form (1) of the UI standard: there is no data at all. Replaces the table card entirely
 * (render it instead of the table, not inside it). Say what to click in the sentence.
 *
 *   {rows.length === 0 ? <EmptyState>No suppliers yet. Click &ldquo;Add Supplier&rdquo;.</EmptyState> : <Card className='p-0 overflow-hidden'>...</Card>}
 *
 * - `icon` (optional) adds a large grey icon above the sentence: first-use screens with a call to action.
 * - `action` (optional) is that call to action, a Button or link shown under the sentence.
 */
export default function EmptyState({ icon: Icon, action, className, children }: { icon?: LucideIcon; action?: ReactNode; className?: string; children: ReactNode }) {
	return (
		<Card className={cn("p-8 text-center text-gray-500 text-sm", className)}>
			{Icon && <Icon className='h-12 w-12 text-gray-300 mx-auto mb-3' />}
			<p>{children}</p>
			{action && <div className='mt-4 flex justify-center'>{action}</div>}
		</Card>
	);
}

/**
 * Empty form (2) of the UI standard: the table has data but the filters match nothing. One row inside the
 * table body, so the header and the filters stay visible. `colSpan` = the number of columns.
 *
 *   <TableBody>{shown.length === 0 ? <EmptyRow colSpan={5}>No items match your filters.</EmptyRow> : shown.map(...)}</TableBody>
 */
export function EmptyRow({ colSpan, children }: { colSpan: number; children: ReactNode }) {
	return (
		<TableRow>
			<TableCell colSpan={colSpan} className='text-center text-muted-foreground py-8'>
				{children}
			</TableCell>
		</TableRow>
	);
}
