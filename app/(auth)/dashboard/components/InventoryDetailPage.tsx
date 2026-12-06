import React from "react";
import { notFound } from "next/navigation";
import prismaClient from "@/lib/prisma";
import InventoryItemCard from "./InventoryItemCard";
import { formatDubaiDateTime } from "@/lib/dubai-time";
import { getItemGroups } from "./item-group-actions";
import { groupOptions, groupPath } from "@/lib/item-groups";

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
			transactions: {
				orderBy: {
					createdAt: "desc",
				},
			},
		},
	});

	const groups = await getItemGroups();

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
		unit: item.unit,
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
			editedNote: txn.editedAt ? `corrected ${formatDubaiDateTime(txn.editedAt)} by ${txn.editedByName ?? "—"}` : "",
		})),
	};

	return <InventoryItemCard item={formattedItem} role={role} groups={groupOptions(groups)} />;
}

export default InventoryDetailPage;
