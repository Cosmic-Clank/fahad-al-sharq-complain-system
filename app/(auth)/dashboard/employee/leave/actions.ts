"use server";

import { z } from "zod";
import { auth } from "@/auth";
import prismaClient from "@/lib/prisma";
import { logActivity } from "@/lib/activity-log";
import { HR_STAFF_ROLES } from "@/lib/hr-roles";
import { todayYmdDubai } from "@/lib/hr-dates";
import { countLeaveDays, describeLeaveChange, leaveContentChanged, leaveSignatureRequired, LEAVE_TYPE_LABELS, validateLeaveRange } from "@/lib/hr-leave";
import { revalidateLeave, isValidSignature, findOverlappingLeave, withLeaveLock } from "@/lib/hr-leave-server";

const requestSchema = z.object({
	type: z.enum(["ANNUAL", "SICK", "EMERGENCY", "UNPAID"], { required_error: "Please choose the type of leave." }),
	startDate: z.string(),
	endDate: z.string(),
	reason: z.string().max(500).optional().or(z.literal("")),
	employeeSignature: z.string().optional().or(z.literal("")),
});

/** Employee requests leave for themselves. Signature rules are decided here, never by the browser. */
export async function requestLeave(formData: FormData) {
	const session = await auth();
	if (!session?.user?.id) return { success: false, message: "Please log in." };
	const userId = Number(session.user.id);

	const parsed = requestSchema.safeParse({
		type: formData.get("type") ?? undefined,
		startDate: formData.get("startDate") ?? "",
		endDate: formData.get("endDate") ?? "",
		reason: formData.get("reason") ?? "",
		employeeSignature: formData.get("employeeSignature") ?? "",
	});
	if (!parsed.success) return { success: false, message: parsed.error.errors[0].message };
	const d = parsed.data;

	const rangeError = validateLeaveRange(d.type, d.startDate, d.endDate, todayYmdDubai());
	if (rangeError) return { success: false, message: rangeError };

	const user = await prismaClient.user.findUnique({
		where: { id: userId },
		select: { fullName: true, role: true, employeeProfile: { select: { joiningDate: true } } },
	});
	if (!user || !HR_STAFF_ROLES.includes(user.role)) return { success: false, message: "Unauthorized. Please log in." };

	const signatureRequired = leaveSignatureRequired(user.employeeProfile?.joiningDate);
	const signature = isValidSignature(d.employeeSignature) ? d.employeeSignature : null;
	if (signatureRequired && !signature) return { success: false, message: "Please sign in the box before sending your request." };

	try {
		const days = countLeaveDays(d.startDate, d.endDate);
		// overlap check + create under one lock: a double submit can't create two requests
		const leave = await withLeaveLock(userId, async (tx) => {
			if (await findOverlappingLeave(userId, d.startDate, d.endDate, undefined, tx)) return null;
			return tx.leaveRequest.create({
				data: {
					userId,
					type: d.type,
					startDate: d.startDate,
					endDate: d.endDate,
					days,
					reason: d.reason?.trim() || null,
					signatureRequired,
					employeeSignatureBase64: signature,
				},
			});
		});
		if (!leave) return { success: false, message: "You already have leave on some of these days. Check your requests below." };
		await logActivity({
			actorId: userId,
			targetUserId: userId,
			action: "LEAVE_REQUEST",
			entityType: "LeaveRequest",
			entityId: leave.id,
			details: `${user.fullName} requested ${days} day(s) of ${LEAVE_TYPE_LABELS[d.type]} (${d.startDate} to ${d.endDate})${signature ? ", signed" : ""}`,
		});
		revalidateLeave(userId);
		return { success: true, message: "Leave request sent — the admin will review it." };
	} catch (error) {
		console.error("Error requesting leave:", error);
		return { success: false, message: "Failed to send the leave request. Please try again." };
	}
}

/** Employee withdraws their own request while it is still waiting for approval. */
export async function cancelMyLeave(leaveId: number) {
	const session = await auth();
	if (!session?.user?.id) return { success: false, message: "Please log in." };
	const userId = Number(session.user.id);
	if (!Number.isInteger(leaveId)) return { success: false, message: "Leave request not found." };

	const leave = await prismaClient.leaveRequest.findUnique({ where: { id: leaveId } });
	if (!leave || leave.userId !== userId) return { success: false, message: "Leave request not found." };
	if (leave.status !== "PENDING") return { success: false, message: "Only requests that are still waiting can be cancelled." };

	const cancelled = await withLeaveLock(userId, (tx) =>
		tx.leaveRequest.updateMany({ where: { id: leaveId, userId, status: "PENDING" }, data: { status: "CANCELLED", decidedAt: new Date() } })
	);
	if (cancelled.count !== 1) return { success: false, message: "Only requests that are still waiting can be cancelled." };
	await logActivity({
		actorId: userId,
		targetUserId: userId,
		action: "LEAVE_CANCEL",
		entityType: "LeaveRequest",
		entityId: leaveId,
		details: `${session.user.name ?? "Employee"} cancelled their leave request (${leave.startDate} to ${leave.endDate})`,
	});
	revalidateLeave(userId);
	return { success: true, message: "Leave request cancelled." };
}

const CHANGED_BY_OTHERS = "This leave request was changed by someone else. Close this window and open it again.";

/**
 * Employee edits their own request while it is still waiting for approval (type, dates, reason). Same checks as requesting:
 * the dates are validated again, the overlap check runs under the employee's lock, and the form must carry the `updatedAt` it
 * was opened with. A request that needs a signature must be signed again when the type or dates change (the old signature
 * certified the old content and is replaced); changing only the reason keeps the signature.
 */
export async function updateMyLeave(formData: FormData) {
	const session = await auth();
	if (!session?.user?.id) return { success: false, message: "Please log in." };
	const userId = Number(session.user.id);

	const leaveId = Number(formData.get("leaveId"));
	if (!Number.isInteger(leaveId) || leaveId <= 0) return { success: false, message: "Leave request not found." };
	const parsed = requestSchema.safeParse({
		type: formData.get("type") ?? undefined,
		startDate: formData.get("startDate") ?? "",
		endDate: formData.get("endDate") ?? "",
		reason: formData.get("reason") ?? "",
		employeeSignature: formData.get("employeeSignature") ?? "",
	});
	if (!parsed.success) return { success: false, message: parsed.error.errors[0].message };
	const d = parsed.data;
	const versionText = formData.get("updatedAt");
	const sentVersion = typeof versionText === "string" && versionText ? new Date(versionText) : null;
	if (!sentVersion || Number.isNaN(sentVersion.getTime())) return { success: false, message: CHANGED_BY_OTHERS };

	const user = await prismaClient.user.findUnique({ where: { id: userId }, select: { fullName: true, role: true } });
	if (!user || !HR_STAFF_ROLES.includes(user.role)) return { success: false, message: "Unauthorized. Please log in." };

	const signature = isValidSignature(d.employeeSignature) ? d.employeeSignature : null;
	const reason = d.reason?.trim() || null;

	try {
		const outcome = await withLeaveLock(userId, async (tx) => {
			const leave = await tx.leaveRequest.findUnique({ where: { id: leaveId } });
			if (!leave || leave.userId !== userId) return { ok: false as const, message: "Leave request not found." };
			if (leave.status !== "PENDING") return { ok: false as const, message: "Only requests that are still waiting can be edited." };
			if (leave.updatedAt.getTime() !== sentVersion.getTime()) return { ok: false as const, message: CHANGED_BY_OTHERS };

			const contentChanged = leaveContentChanged(leave, { type: d.type, startDate: d.startDate, endDate: d.endDate, days: 0 });
			// Dates that did not change are not re-checked (a waiting request may already have started); changed ones follow the creation rules
			if (contentChanged) {
				const rangeError = validateLeaveRange(d.type, d.startDate, d.endDate, todayYmdDubai());
				if (rangeError) return { ok: false as const, message: rangeError };
				if (leave.signatureRequired && !signature) return { ok: false as const, message: "Please sign in the box before sending your request." };
			}
			const days = countLeaveDays(d.startDate, d.endDate);
			const before = { type: leave.type, startDate: leave.startDate, endDate: leave.endDate, days: leave.days, reason: leave.reason, status: leave.status, decisionNote: leave.decisionNote };
			const after = { type: d.type, startDate: d.startDate, endDate: d.endDate, days, reason, status: leave.status, decisionNote: leave.decisionNote };
			const changes = describeLeaveChange(before, after);
			if (!changes) return { ok: false as const, message: "Nothing was changed." };
			if (contentChanged && (await findOverlappingLeave(userId, d.startDate, d.endDate, leaveId, tx))) {
				return { ok: false as const, message: "You already have leave on some of these days. Check your requests below." };
			}
			const updated = await tx.leaveRequest.updateMany({
				where: { id: leaveId, userId, status: "PENDING", updatedAt: leave.updatedAt },
				data: {
					type: d.type,
					startDate: d.startDate,
					endDate: d.endDate,
					days,
					reason,
					// a fresh signature replaces the old one and clears any "edited after signing" mark
					...(contentChanged && leave.signatureRequired ? { employeeSignatureBase64: signature, editedAfterSigningAt: null, editedAfterSigningBy: null, signedContent: null } : {}),
				},
			});
			if (updated.count !== 1) return { ok: false as const, message: CHANGED_BY_OTHERS };
			return { ok: true as const, details: `${changes}${contentChanged && leave.signatureRequired ? ", signed again" : ""}` };
		});
		if (!outcome.ok) return { success: false, message: outcome.message };
		await logActivity({
			actorId: userId,
			targetUserId: userId,
			action: "LEAVE_UPDATE",
			entityType: "LeaveRequest",
			entityId: leaveId,
			details: `${user.fullName} edited their waiting leave request #${leaveId}: ${outcome.details}`,
		});
		revalidateLeave(userId);
		return { success: true, message: "Leave request updated." };
	} catch (error) {
		console.error("Error updating leave request:", error);
		return { success: false, message: "Failed to update the leave request." };
	}
}
