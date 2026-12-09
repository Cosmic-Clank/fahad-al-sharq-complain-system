"use server";

import { z } from "zod";
import prismaClient from "@/lib/prisma";
import { logActivity } from "@/lib/activity-log";
import { HR_STAFF_ROLES } from "@/lib/hr-roles";
import { countLeaveDays, describeLeaveChange, leaveContentChanged, leaveContentSummary, leaveSignatureRequired, LEAVE_STATUS_LABELS, LEAVE_TYPE_LABELS, MAX_LEAVE_DAYS } from "@/lib/hr-leave";
import { findOverlappingLeave, withLeaveLock, revalidateLeave, isValidSignature } from "@/lib/hr-leave-server";
import { requireHrAccess } from "@/lib/authz";

const signatureOrEmpty = z.string().optional().or(z.literal(""));
const validSignature = (s: string | undefined) => (isValidSignature(s) ? s : null);

const decideSchema = z.object({
	leaveId: z.coerce.number().int().positive(),
	decision: z.enum(["APPROVED", "REJECTED"]),
	adminSignature: signatureOrEmpty,
	note: z.string().max(500).optional().or(z.literal("")),
});

/** Approve or reject a pending request. Approving a signature-required request needs the admin's signature. */
export async function decideLeave(formData: FormData) {
	const admin = await requireHrAccess();
	if (!admin) return { success: false, message: "Only admins can approve leave." };

	const parsed = decideSchema.safeParse({
		leaveId: formData.get("leaveId"),
		decision: formData.get("decision"),
		adminSignature: formData.get("adminSignature") ?? "",
		note: formData.get("note") ?? "",
	});
	if (!parsed.success) return { success: false, message: "Validation error." };
	const d = parsed.data;

	const leave = await prismaClient.leaveRequest.findUnique({ where: { id: d.leaveId }, include: { user: { select: { fullName: true } } } });
	if (!leave) return { success: false, message: "Leave request not found." };
	if (leave.status !== "PENDING") return { success: false, message: "Only requests that are still waiting can be approved or rejected." };

	const adminSignature = validSignature(d.adminSignature);
	if (d.decision === "APPROVED") {
		if (leave.signatureRequired && !adminSignature) return { success: false, message: "Your signature is required to approve this leave." };
	}

	try {
		const outcome = await withLeaveLock(leave.userId, async (tx) => {
			if (d.decision === "APPROVED" && (await findOverlappingLeave(leave.userId, leave.startDate, leave.endDate, leave.id, tx))) return "overlap";
			// Conditional on PENDING: a request cancelled or decided a moment ago is left alone
			const updated = await tx.leaveRequest.updateMany({
				where: { id: d.leaveId, status: "PENDING" },
				data: {
					status: d.decision,
					decidedAt: new Date(),
					decidedByName: admin.name,
					decisionNote: d.note?.trim() || null,
					adminSignatureBase64: d.decision === "APPROVED" ? adminSignature : null,
				},
			});
			return updated.count === 1 ? "ok" : "stale";
		});
		if (outcome === "overlap") return { success: false, message: "This employee already has leave on some of these days." };
		if (outcome === "stale") return { success: false, message: "Only requests that are still waiting can be approved or rejected." };
		await logActivity({
			actorId: admin.id,
			targetUserId: leave.userId,
			action: d.decision === "APPROVED" ? "LEAVE_APPROVE" : "LEAVE_REJECT",
			entityType: "LeaveRequest",
			entityId: leave.id,
			details: `${admin.name} ${d.decision === "APPROVED" ? "approved" : "rejected"} ${leave.days} day(s) of ${LEAVE_TYPE_LABELS[leave.type]} for ${leave.user.fullName} (${leave.startDate} to ${leave.endDate})`,
		});
		revalidateLeave(leave.userId);
		return { success: true, message: d.decision === "APPROVED" ? "Leave approved." : "Leave rejected." };
	} catch (error) {
		console.error("Error deciding leave:", error);
		return { success: false, message: "Failed to update the leave request." };
	}
}

const recordSchema = z.object({
	userId: z.coerce.number().int().positive(),
	type: z.enum(["ANNUAL", "SICK", "EMERGENCY", "UNPAID"], { required_error: "Please choose the type of leave." }),
	startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Please choose both a start and an end date."),
	endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Please choose both a start and an end date."),
	reason: z.string().max(500).optional().or(z.literal("")),
	employeeSignature: signatureOrEmpty,
	adminSignature: signatureOrEmpty,
});

/**
 * HR records leave on the employee's behalf (for staff who don't use the app).
 * It is approved immediately; past dates are allowed since HR may record after the fact.
 */
export async function recordLeave(formData: FormData) {
	const admin = await requireHrAccess();
	if (!admin) return { success: false, message: "Only admins can approve leave." };

	const parsed = recordSchema.safeParse({
		userId: formData.get("userId"),
		type: formData.get("type") ?? undefined,
		startDate: formData.get("startDate") ?? "",
		endDate: formData.get("endDate") ?? "",
		reason: formData.get("reason") ?? "",
		employeeSignature: formData.get("employeeSignature") ?? "",
		adminSignature: formData.get("adminSignature") ?? "",
	});
	if (!parsed.success) return { success: false, message: parsed.error.errors[0].message };
	const d = parsed.data;

	if (d.endDate < d.startDate) return { success: false, message: "The end date must be on or after the start date." };
	const days = countLeaveDays(d.startDate, d.endDate);
	if (days > MAX_LEAVE_DAYS) return { success: false, message: `A single leave request can be at most ${MAX_LEAVE_DAYS} days.` };

	const employee = await prismaClient.user.findUnique({
		where: { id: d.userId, role: { in: HR_STAFF_ROLES } },
		select: { fullName: true, employeeProfile: { select: { joiningDate: true } } },
	});
	if (!employee) return { success: false, message: "Employee not found." };

	const signatureRequired = leaveSignatureRequired(employee.employeeProfile?.joiningDate);
	const employeeSignature = validSignature(d.employeeSignature);
	const adminSignature = validSignature(d.adminSignature);
	if (signatureRequired && (!employeeSignature || !adminSignature)) {
		return { success: false, message: "Both signatures are required (2+ years of service or no joining date set)." };
	}

	try {
		const leave = await withLeaveLock(d.userId, async (tx) => {
			if (await findOverlappingLeave(d.userId, d.startDate, d.endDate, undefined, tx)) return null;
			return tx.leaveRequest.create({
				data: {
					userId: d.userId,
					type: d.type,
					startDate: d.startDate,
					endDate: d.endDate,
					days,
					reason: d.reason?.trim() || null,
					status: "APPROVED",
					signatureRequired,
					employeeSignatureBase64: employeeSignature,
					adminSignatureBase64: adminSignature,
					createdByAdminName: admin.name,
					decidedAt: new Date(),
					decidedByName: admin.name,
				},
			});
		});
		if (!leave) return { success: false, message: "This employee already has leave on some of these days." };
		await logActivity({
			actorId: admin.id,
			targetUserId: d.userId,
			action: "LEAVE_RECORD",
			entityType: "LeaveRequest",
			entityId: leave.id,
			details: `${admin.name} recorded ${days} day(s) of ${LEAVE_TYPE_LABELS[d.type]} for ${employee.fullName} (${d.startDate} to ${d.endDate})`,
		});
		revalidateLeave(d.userId);
		return { success: true, message: "Leave recorded and approved." };
	} catch (error) {
		console.error("Error recording leave:", error);
		return { success: false, message: "Failed to record the leave. Please try again." };
	}
}

const updateSchema = z.object({
	leaveId: z.coerce.number().int().positive(),
	type: z.enum(["ANNUAL", "SICK", "EMERGENCY", "UNPAID"], { required_error: "Please choose the type of leave." }),
	startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Please choose both a start and an end date."),
	endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Please choose both a start and an end date."),
	reason: z.string().max(500).optional().or(z.literal("")),
	status: z.enum(["PENDING", "APPROVED", "REJECTED", "CANCELLED"]),
	note: z.string().max(500).optional().or(z.literal("")),
	adminSignature: signatureOrEmpty,
});

const CHANGED_BY_OTHERS = "This leave request was changed by someone else. Close this window and open it again.";

/** The version a form was opened with (ISO timestamp), or null when missing / not a date. */
function parseVersion(v: FormDataEntryValue | null): Date | null {
	if (typeof v !== "string" || !v) return null;
	const d = new Date(v);
	return Number.isNaN(d.getTime()) ? null : d;
}

type UpdateOutcome = { ok: true; details: string; marked: boolean; userId: number; employeeName: string } | { ok: false; message: string };

/**
 * HR (ADMIN / HR_MANAGER) edits any leave request: type, dates (days are recounted), reason, HR note and — once it has been decided —
 * the status. The form must carry the `updatedAt` it was opened with; an edit of a row that changed since is refused.
 *
 * Rules, all checked under the employee's leave lock:
 *  - a waiting request is decided with Approve / Reject (signatures), not here; a decided one can't go back to waiting;
 *  - the result must not overlap the employee's other waiting / approved leave;
 *  - moving a request to Approved needs both signatures when it requires them (the admin's can be drawn in the edit form);
 *  - changing the type or dates of a request that already carries a signature keeps the signature but marks the request
 *    "edited after signing" (who, when, and what the signature originally certified).
 */
export async function updateLeave(formData: FormData) {
	const admin = await requireHrAccess();
	if (!admin) return { success: false, message: "Only admins can change leave." };

	const parsed = updateSchema.safeParse({
		leaveId: formData.get("leaveId"),
		type: formData.get("type") ?? undefined,
		startDate: formData.get("startDate") ?? "",
		endDate: formData.get("endDate") ?? "",
		reason: formData.get("reason") ?? "",
		status: formData.get("status") ?? "",
		note: formData.get("note") ?? "",
		adminSignature: formData.get("adminSignature") ?? "",
	});
	if (!parsed.success) return { success: false, message: parsed.error.errors[0].message };
	const d = parsed.data;

	const sentVersion = parseVersion(formData.get("updatedAt"));
	if (!sentVersion) return { success: false, message: CHANGED_BY_OTHERS };

	if (d.endDate < d.startDate) return { success: false, message: "The end date must be on or after the start date." };
	const days = countLeaveDays(d.startDate, d.endDate);
	if (days === 0) return { success: false, message: "Please choose both a start and an end date." };
	if (days > MAX_LEAVE_DAYS) return { success: false, message: `A single leave request can be at most ${MAX_LEAVE_DAYS} days.` };

	const owner = await prismaClient.leaveRequest.findUnique({ where: { id: d.leaveId }, select: { userId: true } });
	if (!owner) return { success: false, message: "Leave request not found." };

	const newAdminSignature = validSignature(d.adminSignature);
	const note = d.note?.trim() || null;
	const reason = d.reason?.trim() || null;

	try {
		const outcome = await withLeaveLock(owner.userId, async (tx): Promise<UpdateOutcome> => {
			const leave = await tx.leaveRequest.findUnique({ where: { id: d.leaveId }, include: { user: { select: { fullName: true } } } });
			if (!leave) return { ok: false, message: "Leave request not found." };
			if (leave.updatedAt.getTime() !== sentVersion.getTime()) return { ok: false, message: CHANGED_BY_OTHERS };

			if (leave.status === "PENDING" && d.status !== "PENDING") return { ok: false, message: "Use the Approve or Reject buttons to decide a waiting request." };
			if (leave.status !== "PENDING" && d.status === "PENDING") return { ok: false, message: "A request that was already decided cannot be put back to waiting." };

			const statusChanged = leave.status !== d.status;
			let adminSignatureToStore = leave.adminSignatureBase64;
			if (statusChanged && d.status === "APPROVED" && leave.signatureRequired) {
				if (!leave.employeeSignatureBase64) return { ok: false, message: "The employee's signature is missing, so this request cannot be approved." };
				if (!adminSignatureToStore) {
					if (!newAdminSignature) return { ok: false, message: "Your signature is required to approve this leave." };
					adminSignatureToStore = newAdminSignature;
				}
			}

			const before = { type: leave.type, startDate: leave.startDate, endDate: leave.endDate, days: leave.days, reason: leave.reason, status: leave.status, decisionNote: leave.decisionNote };
			const after = { type: d.type, startDate: d.startDate, endDate: d.endDate, days, reason, status: d.status, decisionNote: note };
			const changes = describeLeaveChange(before, after);
			const signatureAdded = adminSignatureToStore !== leave.adminSignatureBase64;
			if (!changes && !signatureAdded) return { ok: false, message: "Nothing was changed." };

			// Waiting or approved leave may not share a day with the employee's other waiting / approved leave
			if ((d.status === "PENDING" || d.status === "APPROVED") && (await findOverlappingLeave(leave.userId, d.startDate, d.endDate, leave.id, tx))) {
				return { ok: false, message: "This employee already has leave on some of these days." };
			}

			const hasSignature = !!(leave.employeeSignatureBase64 || leave.adminSignatureBase64);
			const marked = hasSignature && leaveContentChanged(before, after);
			const now = new Date();
			const updated = await tx.leaveRequest.updateMany({
				where: { id: leave.id, updatedAt: leave.updatedAt },
				data: {
					type: d.type,
					startDate: d.startDate,
					endDate: d.endDate,
					days,
					reason,
					decisionNote: note,
					...(statusChanged ? { status: d.status, decidedAt: now, decidedByName: admin.name } : {}),
					...(signatureAdded ? { adminSignatureBase64: adminSignatureToStore } : {}),
					...(marked ? { editedAfterSigningAt: now, editedAfterSigningBy: admin.name, signedContent: leave.signedContent ?? leaveContentSummary(before) } : {}),
				},
			});
			if (updated.count !== 1) return { ok: false, message: CHANGED_BY_OTHERS };
			return {
				ok: true,
				marked,
				userId: leave.userId,
				employeeName: leave.user.fullName,
				details: `${changes || "admin signature added"}${signatureAdded && changes ? ", admin signature added" : ""}${marked ? " — signature kept, request marked edited after signing" : ""}`,
			};
		});
		if (!outcome.ok) return { success: false, message: outcome.message };
		await logActivity({
			actorId: admin.id,
			targetUserId: outcome.userId,
			action: "LEAVE_UPDATE",
			entityType: "LeaveRequest",
			entityId: d.leaveId,
			details: `${admin.name} edited leave request #${d.leaveId} of ${outcome.employeeName}: ${outcome.details}`,
		});
		revalidateLeave(outcome.userId);
		return { success: true, message: "Leave request updated." };
	} catch (error) {
		console.error("Error updating leave:", error);
		return { success: false, message: "Failed to update the leave request." };
	}
}

/** HR deletes a leave request of any status. The signatures live in the row, so they go with it. */
export async function deleteLeave(leaveId: number) {
	const admin = await requireHrAccess();
	if (!admin) return { success: false, message: "Only admins can delete leave." };
	if (!Number.isInteger(leaveId) || leaveId <= 0) return { success: false, message: "Leave request not found." };

	const owner = await prismaClient.leaveRequest.findUnique({ where: { id: leaveId }, select: { userId: true } });
	if (!owner) return { success: false, message: "Leave request not found." };

	try {
		const deleted = await withLeaveLock(owner.userId, async (tx) => {
			const leave = await tx.leaveRequest.findUnique({ where: { id: leaveId }, include: { user: { select: { fullName: true } } } });
			if (!leave) return null;
			await tx.leaveRequest.delete({ where: { id: leaveId } });
			return leave;
		});
		if (!deleted) return { success: false, message: "Leave request not found." };
		const signed = [deleted.employeeSignatureBase64 && "employee", deleted.adminSignatureBase64 && "admin"].filter(Boolean).join(" + ");
		await logActivity({
			actorId: admin.id,
			targetUserId: deleted.userId,
			action: "LEAVE_DELETE",
			entityType: "LeaveRequest",
			entityId: leaveId,
			details: `${admin.name} deleted leave request #${leaveId} of ${deleted.user.fullName}: ${leaveContentSummary(deleted)} (${LEAVE_STATUS_LABELS[deleted.status] ?? deleted.status}${deleted.reason ? `, reason "${deleted.reason}"` : ""}${signed ? `, signatures removed: ${signed}` : ""})`,
		});
		revalidateLeave(deleted.userId);
		return { success: true, message: "Leave request deleted." };
	} catch (error) {
		console.error("Error deleting leave:", error);
		return { success: false, message: "Failed to delete the leave request." };
	}
}
