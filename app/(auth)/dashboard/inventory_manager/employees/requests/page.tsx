import React from "react";
import { auth } from "@/auth";
import { getInventoryRequestFocus, getInventoryRequestList } from "../../../components/inventory-request-approval-actions";
import ListCapNotice from "../../../components/ListCapNotice";
import { Package } from "lucide-react";
import PageHeader from "@/components/PageHeader";
import { RequestFilterClient } from "../../../components/RequestFilterClient";
import { withRole } from "@/lib/page-guard";
import { parseRequestFilter } from "@/lib/inventory-transactions";

async function page({ searchParams }: { searchParams?: Promise<{ request?: string }> }) {
	const session = await auth();
	const approverId = Number(session?.user?.id);

	if (!approverId) {
		return <div>Error: Could not get user information</div>;
	}

	// ?request=<id> (the link from a stock movement): just that request (all its items if it has several), whatever its age.
	// Otherwise the newest requests plus every pending one (capped, never unbounded)
	const focusId = parseRequestFilter((await searchParams)?.request);
	const focusRows = focusId ? await getInventoryRequestFocus(focusId) : null;
	const list = focusRows ? { rows: focusRows, total: 0, shown: 0 } : await getInventoryRequestList();
	const allRequests = list.rows;


	return (
		<div className='p-4 space-y-4'>
			<PageHeader icon={Package} title='Inventory Requests' description='Review and approve employee inventory requests' />

			{/* Content */}
			{!focusRows && <ListCapNotice noun='requests' shown={list.shown} total={list.total} hint='Every pending request is always listed. Older approved or rejected ones are not shown.' />}

			<RequestFilterClient
				allRequests={allRequests}
				approverId={approverId}
				role='inventory_manager'
				focusRequestId={focusId}
			/>
		</div>
	);
}

export default withRole(["INVENTORY_MANAGER"], page);