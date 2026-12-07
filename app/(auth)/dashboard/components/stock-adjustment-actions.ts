"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import prismaClient from "@/lib/prisma";
import { requireRole } from "@/lib/authz";
import { logActivity } from "@/lib/activity-log";
import { checkLowStock } from "@/lib/low-stock";
import { lockInventoryItems } from "@/lib/inventory-lock";
import { formatQty, isValidQtyForUnit, QTY_EPSILON , UNIT_SELECT } from "@/lib/inventory-units";
import { ADJUSTMENT_MESSAGES, adjustStockInputSchema, type AdjustStockInput } from "@/lib/stock-adjustment";

export type AdjustStockResult = { success: true; message: string } | { success: false; message: string };

function signed(n: number): string {
	const v = Number(n.toFixed(3));
	return `${v > 0 ? "+" : ""}${v}`;
}

/**
 * Sets the store quantity of an item to the quantity actually counted, and records why.
 * Atomic: the quantity only changes if it still equals what the user saw (`expectedQuantity`);
 * otherwise nothing is written and the user is told the stock moved meanwhile.
 * Only the store's stock is adjusted — technicians' own stock (EmployeeInventory) is untouched.
 */
export async function adjustInventoryStock(input: AdjustStockInput): Promise<AdjustStockResult> {
	const actor = await requireRole(["ADMIN", "INVENTORY_MANAGER"]);
	if (!actor) return { success: false, message: ADJUSTMENT_MESSAGES.unauthorized };

	try {
		const data = adjustStockInputSchema.parse(input);
		const counted = Number(data.countedQuantity.toFixed(3));

		const outcome = await prismaClient.$transaction(async (tx) => {
			// Lock the item so a unit change at the same moment can't slip between the unit check and the write
			await lockInventoryItems(tx, [data.itemId]);
			const item = await tx.inventory.findUnique({ where: { id: data.itemId }, select: { itemName: true, ...UNIT_SELECT, quantity: true } });
			if (!item) return { kind: "missing" as const };
			if (!isValidQtyForUnit(counted, item)) return { kind: "fraction" as const };
			if (Math.abs(item.quantity - data.expectedQuantity) > QTY_EPSILON) return { kind: "changed" as const, quantity: item.quantity, item };

			const before = item.quantity;
			const difference = Number((counted - before).toFixed(3));
			if (Math.abs(difference) <= QTY_EPSILON) return { kind: "same" as const };

			// Conditional write: only if nobody changed the stock since we read it a moment ago
			const updated = await tx.inventory.updateMany({ where: { id: data.itemId, quantity: before }, data: { quantity: counted } });
			if (updated.count !== 1) return { kind: "changed" as const, quantity: null, item };

			await tx.inventoryTransaction.create({
				data: {
					inventoryId: data.itemId,
					transactionType: "ADJUST",
					quantity: difference,
					quantityBefore: before,
					quantityAfter: counted,
					reason: data.reason,
					adjustmentDate: data.adjustmentDate,
					recordedByName: actor.name,
				},
			});
			return { kind: "done" as const, item, before, difference };
		});

		switch (outcome.kind) {
			case "missing":
				return { success: false, message: ADJUSTMENT_MESSAGES.itemNotFound };
			case "fraction":
				return { success: false, message: ADJUSTMENT_MESSAGES.countedWhole };
			case "same":
				return { success: false, message: ADJUSTMENT_MESSAGES.nothingToAdjust };
			case "changed":
				return {
					success: false,
					message: outcome.quantity === null ? "The stock changed while you were adjusting it. Reload the page and try again." : `The stock changed while you were adjusting it (it is now ${formatQty(outcome.quantity, outcome.item)}). Reload the page and try again.`,
				};
		}

		const { item, before, difference } = outcome;
		await logActivity({
			actorId: actor.id,
			action: "INVENTORY_ADJUST",
			entityType: "Inventory",
			entityId: data.itemId,
			details: `${actor.name} adjusted stock of "${item.itemName}": ${formatQty(before, item)} → ${formatQty(counted, item)} (${signed(difference)}), dated ${data.adjustmentDate}. Reason: ${data.reason}`,
		});
		await checkLowStock(data.itemId);

		for (const base of ["/dashboard/inventory_manager", "/dashboard/admin/inventory"]) {
			revalidatePath(base);
			revalidatePath(`${base}/transactions`);
			revalidatePath(`${base}/low-stock`);
		}

		return { success: true, message: `Stock adjusted: ${formatQty(before, item)} → ${formatQty(counted, item)}` };
	} catch (error) {
		if (error instanceof z.ZodError) {
			// The form checks the same rules first, so this is a crafted or stale request: report the first problem
			return { success: false, message: error.errors[0]?.message ?? ADJUSTMENT_MESSAGES.failed };
		}
		console.error("Error adjusting inventory stock:", error);
		return { success: false, message: ADJUSTMENT_MESSAGES.failed };
	}
}
