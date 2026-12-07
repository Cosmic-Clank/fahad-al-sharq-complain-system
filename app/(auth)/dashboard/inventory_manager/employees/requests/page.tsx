import React from "react";
import { auth } from "@/auth";
import { getInventoryRequestList } from "../../../components/inventory-request-approval-actions";
import ListCapNotice from "../../../components/ListCapNotice";
import { Package } from "lucide-react";
import { RequestFilterClient } from "../../../components/RequestFilterClient";
import { withRole } from "@/lib/page-guard";

async function page() {
	const session = await auth();
	const approverId = Number((session?.user as any)?.id);

	if (!approverId) {
		return <div>Error: Could not get user information</div>;
	}

	// The newest requests plus every pending one (capped, never unbounded)
	const list = await getInventoryRequestList();
	const allRequests = list.rows;


	return (
		<div className='p-4 space-y-4'>
			{/* Header */}
			<div className='p-6 bg-white rounded-sm border-t-4 border-primary'>
				<div className="flex items-center justify-between mb-2">
					<div className="flex items-center gap-2">
						<Package className="h-6 w-6 text-primary" />
						<h1 className='text-3xl font-bold'>Inventory Requests</h1>
					</div>
				</div>
				<p className='text-gray-600'>Review and approve employee inventory requests</p>
			</div>

			{/* Content */}
			<ListCapNotice noun='requests' shown={list.shown} total={list.total} hint='Every pending request is always listed. Older approved or rejected ones are not shown.' />

			<RequestFilterClient
				allRequests={allRequests}
				approverId={approverId}
			/>
		</div>
	);
}

export default withRole(["INVENTORY_MANAGER"], page);