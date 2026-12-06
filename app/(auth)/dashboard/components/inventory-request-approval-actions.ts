"use server";

import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { logActivity } from "@/lib/activity-log";
import { requireRole } from "@/lib/authz";
import { QTY_EPSILON, formatQty } from "@/lib/inventory-units";
import { checkLowStock } from "@/lib/low-stock";
import type { Prisma } from "@/app/generated/prisma";

const APPROVER_ROLES = ["ADMIN", "INVENTORY_MANAGER"] as const;

export type ApprovalResult = { success: true; message: string } | { success: false; message: string };

/** All inventory requests (one row per item line; lines of one request share `groupId`), newest first. Approvers only. */
export async function getAllInventoryRequests() {
	if (!(await requireRole([...APPROVER_ROLES]))) return [];
	try {
		return await prisma.inventoryRequest.findMany({
			include: {
				inventory: true,
				employee: { select: { id: true, fullName: true, username: true } },
				approver: { select: { id: true, fullName: true, username: true } },
			},
			orderBy: { createdAt: "desc" },
		});
	} catch (error) {
		console.error("Error fetching inventory requests:", error);
		throw new Error("Failed to fetch inventory requests");
	}
}

function revalidateRequests() {
	revalidatePath("/dashboard/inventory_manager/employees/requests");
	revalidatePath("/dashboard/admin/inventory/requests");
	revalidatePath("/dashboard/employee/inventory");
	revalidatePath("/dashboard/employee/my-inventory");
	// stock levels changed
	revalidatePath("/dashboard/inventory_manager");
	revalidatePath("/dashboard/admin/inventory");
}

class InsufficientStockError extends Error {}

type Actor = { id: number; name: string };
type LineRequest = Prisma.InventoryRequestGetPayload<{ include: { inventory: { select: { itemName: true } }; employee: { select: { fullName: true } } } }>;

/**
 * Approve one request line inside a transaction: claim it (only while PENDING), take the quantity
 * from store stock (only while enough remains) and give it to the employee. Throws
 * InsufficientStockError when stock is short, so the caller's transaction rolls back (including the claim).
 */
async function approveLineInTx(tx: Prisma.TransactionClient, requestId: number, actor: Actor): Promise<{ ok: true; request: LineRequest } | { ok: false; message: string }> {
	const request = await tx.inventoryRequest.findUnique({
		where: { id: requestId },
		include: { inventory: { select: { itemName: true } }, employee: { select: { fullName: true } } },
	});
	if (!request) return { ok: false, message: "Inventory request not found." };

	const claimed = await tx.inventoryRequest.updateMany({
		where: { id: requestId, status: "PENDING" },
		data: { status: "APPROVED", approvedBy: actor.id, approvedAt: new Date() },
	});
	if (claimed.count !== 1) return { ok: false, message: "Only pending requests can be approved or rejected." };

	const taken = await tx.inventory.updateMany({
		where: { id: request.inventoryId, quantity: { gte: request.quantity - QTY_EPSILON } },
		data: { quantity: { decrement: request.quantity } },
	});
	if (taken.count !== 1) throw new InsufficientStockError();

	await tx.inventoryTransaction.create({
		data: {
			inventoryId: request.inventoryId,
			quantity: request.quantity,
			transactionType: "REQUEST",
			notes: `Approved request #${request.id} for ${request.employee.fullName} (approved by ${actor.name})`,
			employeeId: request.employeeId,
		},
	});
	await tx.employeeInventory.upsert({
		where: { employeeId_inventoryId: { employeeId: request.employeeId, inventoryId: request.inventoryId } },
		update: { quantity: { increment: request.quantity } },
		create: { employeeId: request.employeeId, inventoryId: request.inventoryId, quantity: request.quantity },
	});
	return { ok: true, request };
}

function approveLog(actor: Actor, request: LineRequest, groupId?: number | null) {
	return logActivity({
		actorId: actor.id,
		targetUserId: request.employeeId,
		action: "INVENTORY_REQUEST_APPROVE",
		entityType: "InventoryRequest",
		entityId: request.id,
		details: `${actor.name} approved request #${request.id}: ${request.quantity} of "${request.inventory.itemName}" for ${request.employee.fullName}${groupId ? ` (request group #${groupId})` : ""}`,
	});
}

/** Rejection reasons are stored as a "REJECTION: …" line appended to the request's own notes. */
function withRejectionNote(notes: string | null, reason: string): string | null {
	if (!reason) return notes;
	const line = `REJECTION: ${reason}`;
	return notes ? `${notes}\n${line}` : line;
}

/**
 * Approve a pending request (one item line): move the quantity from store stock into the
 * employee's stock. Runs in one transaction and only claims the request while it is still
 * PENDING, so a double click or two approvers can't approve twice, and stock is only
 * decremented while enough remains. Works for single requests and for one line of a group.
 * `_approverId` is ignored — the logged-in user is the approver.
 */
export async function approveInventoryRequest(requestId: number, _approverId?: number): Promise<ApprovalResult> {
	const actor = await requireRole([...APPROVER_ROLES]);
	if (!actor) return { success: false, message: "Unauthorized. Please log in." };

	try {
		const outcome = await prisma.$transaction((tx) => approveLineInTx(tx, requestId, actor));
		if (!outcome.ok) return { success: false, message: outcome.message };

		await approveLog(actor, outcome.request, outcome.request.groupId);
		await checkLowStock(outcome.request.inventoryId);
		revalidateRequests();
		return { success: true, message: "Inventory request approved." };
	} catch (error) {
		if (error instanceof InsufficientStockError) {
			return { success: false, message: "Not enough stock to approve this request." };
		}
		console.error("Error approving inventory request:", error);
		return { success: false, message: "Failed to approve the request. Please try again." };
	}
}

/**
 * Approve every still-pending line of a grouped request — all or nothing. One transaction: if any
 * line lacks stock (or was approved/rejected in the meantime and nothing is left), nothing changes,
 * and the message names the short items so the approver can approve/reject lines one by one instead.
 */
export async function approveInventoryRequestGroup(groupId: number): Promise<ApprovalResult> {
	const actor = await requireRole([...APPROVER_ROLES]);
	if (!actor) return { success: false, message: "Unauthorized. Please log in." };

	try {
		const approved = await prisma.$transaction(async (tx) => {
			const pending = await tx.inventoryRequest.findMany({ where: { groupId, status: "PENDING" }, select: { id: true }, orderBy: { id: "asc" } });
			const done: LineRequest[] = [];
			for (const { id } of pending) {
				const res = await approveLineInTx(tx, id, actor);
				if (!res.ok) throw new GroupLineError(res.message); // a line was decided meanwhile: undo everything
				done.push(res.request);
			}
			return done;
		});
		if (approved.length === 0) return { success: false, message: "Only pending requests can be approved or rejected." };

		for (const request of approved) await approveLog(actor, request, groupId);
		await logActivity({
			actorId: actor.id,
			targetUserId: approved[0].employeeId,
			action: "INVENTORY_REQUEST_GROUP_APPROVE",
			entityType: "InventoryRequestGroup",
			entityId: groupId,
			details: `${actor.name} approved ${approved.length} item(s) of request group #${groupId} for ${approved[0].employee.fullName}`,
		});
		await checkLowStock(approved.map((r) => r.inventoryId));
		revalidateRequests();
		return { success: true, message: approved.length === 1 ? "Inventory request approved." : `Approved all ${approved.length} items of the request.` };
	} catch (error) {
		if (error instanceof InsufficientStockError) {
			const short = await shortLines(groupId);
			return {
				success: false,
				message: short
					? `Not enough stock to approve: ${short}. Nothing was approved. Approve the other items one by one, or reject these.`
					: "Not enough stock to approve this request. Nothing was approved.",
			};
		}
		if (error instanceof GroupLineError) return { success: false, message: error.message };
		console.error("Error approving inventory request group:", error);
		return { success: false, message: "Failed to approve the request. Please try again." };
	}
}

class GroupLineError extends Error {}

/** "Cable (available 2 m, requested 5 m); …" for the pending lines whose item is short right now (message only). */
async function shortLines(groupId: number): Promise<string> {
	const lines = await prisma.inventoryRequest.findMany({ where: { groupId, status: "PENDING" }, include: { inventory: true }, orderBy: { id: "asc" } });
	return lines
		.filter((l) => l.quantity > l.inventory.quantity + QTY_EPSILON)
		.map((l) => `${l.inventory.itemName} (available ${formatQty(l.inventory.quantity, l.inventory.unit)}, requested ${formatQty(l.quantity, l.inventory.unit)})`)
		.join("; ");
}

/**
 * Reject a pending request. The reason is added to the request's notes
 * (the employee's own notes are kept). `_approverId` is ignored.
 */
export async function rejectInventoryRequest(requestId: number, _approverId?: number, rejectionReason?: string): Promise<ApprovalResult> {
	const actor = await requireRole([...APPROVER_ROLES]);
	if (!actor) return { success: false, message: "Unauthorized. Please log in." };

	const reason = rejectionReason?.trim().slice(0, 500) || "";
	try {
		const request = await prisma.inventoryRequest.findUnique({
			where: { id: requestId },
			include: { employee: { select: { fullName: true } } },
		});
		if (!request) return { success: false, message: "Inventory request not found." };

		const claimed = await prisma.inventoryRequest.updateMany({
			where: { id: requestId, status: "PENDING" },
			data: {
				status: "REJECTED",
				approvedBy: actor.id,
				approvedAt: new Date(),
				...(reason ? { notes: withRejectionNote(request.notes, reason) } : {}),
			},
		});
		if (claimed.count !== 1) return { success: false, message: "Only pending requests can be approved or rejected." };

		await logActivity({
			actorId: actor.id,
			targetUserId: request.employeeId,
			action: "INVENTORY_REQUEST_REJECT",
			entityType: "InventoryRequest",
			entityId: requestId,
			details: `${actor.name} rejected request #${requestId} of ${request.employee.fullName}${reason ? `: ${reason}` : ""}`,
		});
		revalidateRequests();
		return { success: true, message: "Inventory request rejected." };
	} catch (error) {
		console.error("Error rejecting inventory request:", error);
		return { success: false, message: "Failed to reject the request. Please try again." };
	}
}

/** Reject every still-pending line of a grouped request (one transaction, same reason on each line). */
export async function rejectInventoryRequestGroup(groupId: number, rejectionReason?: string): Promise<ApprovalResult> {
	const actor = await requireRole([...APPROVER_ROLES]);
	if (!actor) return { success: false, message: "Unauthorized. Please log in." };

	const reason = rejectionReason?.trim().slice(0, 500) || "";
	try {
		const rejected = await prisma.$transaction(async (tx) => {
			const pending = await tx.inventoryRequest.findMany({ where: { groupId, status: "PENDING" }, include: { employee: { select: { fullName: true } } }, orderBy: { id: "asc" } });
			for (const line of pending) {
				const claimed = await tx.inventoryRequest.updateMany({
					where: { id: line.id, status: "PENDING" },
					data: { status: "REJECTED", approvedBy: actor.id, approvedAt: new Date(), ...(reason ? { notes: withRejectionNote(line.notes, reason) } : {}) },
				});
				if (claimed.count !== 1) throw new GroupLineError("Only pending requests can be approved or rejected.");
			}
			return pending;
		});
		if (rejected.length === 0) return { success: false, message: "Only pending requests can be approved or rejected." };

		for (const line of rejected) {
			await logActivity({
				actorId: actor.id,
				targetUserId: line.employeeId,
				action: "INVENTORY_REQUEST_REJECT",
				entityType: "InventoryRequest",
				entityId: line.id,
				details: `${actor.name} rejected request #${line.id} of ${line.employee.fullName} (request group #${groupId})${reason ? `: ${reason}` : ""}`,
			});
		}
		await logActivity({
			actorId: actor.id,
			targetUserId: rejected[0].employeeId,
			action: "INVENTORY_REQUEST_GROUP_REJECT",
			entityType: "InventoryRequestGroup",
			entityId: groupId,
			details: `${actor.name} rejected ${rejected.length} item(s) of request group #${groupId} of ${rejected[0].employee.fullName}${reason ? `: ${reason}` : ""}`,
		});
		revalidateRequests();
		return { success: true, message: rejected.length === 1 ? "Inventory request rejected." : `Rejected all ${rejected.length} items of the request.` };
	} catch (error) {
		if (error instanceof GroupLineError) return { success: false, message: error.message };
		console.error("Error rejecting inventory request group:", error);
		return { success: false, message: "Failed to reject the request. Please try again." };
	}
}
