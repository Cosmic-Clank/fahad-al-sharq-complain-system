import React from "react";
import Link from "next/link";
import { Plus, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { withRole } from "@/lib/page-guard";
import { isInRange, resolveRange } from "@/lib/request-date-range";
import { countReturns } from "@/lib/inventory-return";
import { getMyInventoryReturns } from "../../components/inventory-return-actions";
import PageHeader from "@/components/PageHeader";
import EmptyState from "@/components/EmptyState";
import { RequestDateFilter } from "../../components/RequestDateFilter";
import { ReturnCard } from "../../components/ReturnCard";

async function page({ searchParams }: { searchParams: Promise<{ range?: string; from?: string; to?: string }> }) {
	const sp = await searchParams;
	const all = await getMyInventoryReturns();
	const range = resolveRange(sp);
	const returns = all.filter((r) => isInRange(r.createdAt, range));
	const counts = countReturns(returns);

	return (
		<div className='p-4 space-y-4'>
			<PageHeader
				icon={Undo2}
				title='My Returns'
				description='Items you handed back from your stock to the warehouse'
				action={
					<Link href='/dashboard/employee/returns/new'>
						<Button className='gap-2'>
							<Plus className='h-4 w-4' />
							Return Items
						</Button>
					</Link>
				}
			/>

			{all.length > 0 && <RequestDateFilter counts={counts} labels={{ one: "return", many: "returns", approved: "Received" }} />}

			{all.length === 0 ? (
				<EmptyState
					icon={Undo2}
					action={
						<Link href='/dashboard/employee/returns/new'>
							<Button className='gap-2'>
								<Plus className='h-4 w-4' />
								Return Items to the Warehouse
							</Button>
						</Link>
					}>
					No returns yet
				</EmptyState>
			) : returns.length === 0 ? (
				<EmptyState icon={Undo2}>No returns in this period</EmptyState>
			) : (
				<div className='space-y-3'>
					{returns.map((r) => (
						<ReturnCard key={r.id} ret={r} viewer='technician' />
					))}
				</div>
			)}
		</div>
	);
}

export default withRole(["EMPLOYEE"], page);
