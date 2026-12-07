import React from "react";
import { notFound } from "next/navigation";
import prismaClient from "@/lib/prisma";
import { CUSTOM_UNIT_SELECT, unitRef } from "@/lib/inventory-units";
import { listUnits } from "@/lib/inventory-units-server";
import InventoryItemCard from "./InventoryItemCard";
import { formatDubaiDateTime } from "@/lib/dubai-time";
import { getItemGroups } from "./item-group-actions";
import { groupOptions, groupPath } from "@/lib/item-groups";
import { toTxnRequestLink, TXN_REQUEST_SELECT } from "@/lib/inventory-transactions";
import { STOCK_LABEL } from "@/lib/inventory-request-building";

interface InventoryDetailPageProps {
	id: string;
	role?: string;
}

async function InventoryDetailPage({ id, role = "inventory_manager" }: InventoryDetailPageProps) {
	const itemId = Number(id);
	if (!Number.isInteger(itemId)) notFound();

	// Fetch the inventory item with its transactions
	const item = await prismaClient.inventory.findUnique({
		where: {
			id: itemId,
		},
		include: {
			customUnit: { select: CUSTOM_UNIT_SELECT },
			transactions: {
				orderBy: {
					createdAt: "desc",
				},
				// the request behind a stock movement (only movements recorded after requests were linked have one)
				include: { request: { select: TXN_REQUEST_SELECT } },
			},
		},
	});

	const groups = await getItemGroups();
	// Active units, plus this item's own even if it has since been deactivated
	const units = (await listUnits({ includeInactive: true })).filter((u) => u.active || u.customUnitId === item?.customUnitId);

	// Handle case where item is not found
	if (!item) {
		notFound();
	}

	// Format the data for the client component
	const formattedItem = {
		id: String(item.id),
		itemName: item.itemName,
		itemCode: item.itemCode || "",
		category: item.category || "",
		description: item.description || "",
		quantity: item.quantity,
		unit: unitRef(item),
		unitKey: item.customUnitId !== null ? `CUSTOM:${item.customUnitId}` : item.unit,
		minQuantity: item.minQuantity,
		groupId: item.groupId === null ? "" : String(item.groupId),
		groupPath: groupPath(groups, item.groupId) ?? "",
		unitPrice: item.unitPrice || null,
		supplier: item.supplier || "",
		location: item.location || "",
		division: item.division,
		imageUrl: item.imageUrl || null,
		createdAt: formatDubaiDateTime(item.createdAt),
		updatedAt: formatDubaiDateTime(item.updatedAt),
		transactions: item.transactions.map((txn) => ({
			id: String(txn.id),
			quantity: txn.quantity,
			transactionType: txn.transactionType,
			notes: txn.notes || "",
			createdAt: formatDubaiDateTime(txn.createdAt),
			quantityBefore: txn.quantityBefore,
			quantityAfter: txn.quantityAfter,
			reason: txn.reason || "",
			adjustmentDate: txn.adjustmentDate || "",
			recordedByName: txn.recordedByName || "",
			voided: !!txn.voidedAt,
			voidReason: txn.voidReason || "",
			originalQuantity: txn.originalQuantity,
			requestLink: toTxnRequestLink(txn.request, STOCK_LABEL),
			editedNote: txn.editedAt ? `corrected ${formatDubaiDateTime(txn.editedAt)} by ${txn.editedByName ?? "—"}` : "",
		})),
	};

	return <InventoryItemCard item={formattedItem} role={role} groups={groupOptions(groups)} units={units} />;
}

export default InventoryDetailPage;
