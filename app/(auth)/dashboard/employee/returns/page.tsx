import React from "react";
import Link from "next/link";
import { Plus, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { withRole } from "@/lib/page-guard";
import { isInRange, resolveRange } from "@/lib/request-date-range";
import { countReturns } from "@/lib/inventory-return";
import { getMyInventoryReturns } from "../../components/inventory-return-actions";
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
			<div className='p-6 bg-white rounded-sm border-t-4 border-primary'>
				<div className='flex flex-wrap items-center justify-between gap-2 mb-2'>
					<div className='flex items-center gap-2'>
						<Undo2 className='h-6 w-6 text-primary' />
						<h1 className='text-3xl font-bold'>My Returns</h1>
					</div>
					<Link href='/dashboard/employee/returns/new'>
						<Button className='flex items-center gap-2'>
							<Plus className='h-4 w-4' />
							Return Items
						</Button>
					</Link>
				</div>
				<p className='text-gray-600'>Items you handed back from your stock to the warehouse</p>
			</div>

			{all.length > 0 && <RequestDateFilter counts={counts} labels={{ one: "return", many: "returns", approved: "Received" }} />}

			{all.length === 0 ? (
				<Card className='p-8 text-center'>
					<Undo2 className='h-12 w-12 text-gray-300 mx-auto mb-4' />
					<p className='text-gray-500 mb-6'>No returns yet</p>
					<Link href='/dashboard/employee/returns/new'>
						<Button size='lg' className='flex items-center gap-2 mx-auto'>
							<Plus className='h-4 w-4' />
							Return Items to the Warehouse
						</Button>
					</Link>
				</Card>
			) : returns.length === 0 ? (
				<Card className='p-8 text-center'>
					<Undo2 className='h-12 w-12 text-gray-300 mx-auto mb-4' />
					<p className='text-gray-500'>No returns in this period</p>
				</Card>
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
