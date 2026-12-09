// Server-only leave helpers shared by the employee and admin leave actions.
import { revalidatePath } from "next/cache";
import prismaClient from "./prisma";
import type { Prisma } from "@/app/generated/prisma";
import { leaveDates } from "./hr-leave";
import { isValidSignature } from "./signature-server";

export { isValidSignature };

type Db = Prisma.TransactionClient | typeof prismaClient;

/**
 * Runs `fn` in a transaction holding a per-employee lock, so an overlap check and the
 * write after it can't interleave with another leave write for the same employee
 * (double submit, cancel vs approve, two admins deciding at once).
 */
export function withLeaveLock<T>(userId: number, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
	return prismaClient.$transaction(async (tx) => {
		await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('leave-request'), ${userId}::int)`;
		return fn(tx);
	});
}

/** Pending or approved leave of this employee that shares a day with the range (optionally ignoring one request). */
export function findOverlappingLeave(userId: number, startDate: string, endDate: string, ignoreId?: number, db: Db = prismaClient) {
	return db.leaveRequest.findFirst({
		where: {
			userId,
			status: { in: ["PENDING", "APPROVED"] },
			startDate: { lte: endDate },
			endDate: { gte: startDate },
			...(ignoreId ? { id: { not: ignoreId } } : {}),
		},
		select: { id: true },
	});
}

export function revalidateLeave(userId: number) {
	revalidatePath("/dashboard/employee/leave");
	revalidatePath(`/dashboard/admin/employees/${userId}/leave`);
	revalidatePath(`/dashboard/hr_manager/employees/${userId}/leave`);
	revalidatePath("/dashboard/admin/hr/leave");
	revalidatePath("/dashboard/hr_manager/leave");
	revalidatePath("/dashboard/admin/hr/attendance");
	revalidatePath("/dashboard/hr_manager/attendance");
	revalidatePath(`/dashboard/admin/employees/${userId}/attendance`);
	revalidatePath(`/dashboard/hr_manager/employees/${userId}/attendance`);
	revalidatePath("/dashboard/admin/hr/technician-report");
	revalidatePath("/dashboard/hr_manager/technician-report");
}

/** Leave requests serialized for LeaveSection (dates as display strings, signatures as booleans). */
export async function getLeaveRows(where: { userId?: number; status?: "PENDING" | { not: "PENDING" } }, take = 100) {
	const rows = await prismaClient.leaveRequest.findMany({
		where,
		orderBy: [{ startDate: "desc" }, { id: "desc" }],
		take,
		select: {
			id: true,
			userId: true,
			type: true,
			startDate: true,
			endDate: true,
			days: true,
			reason: true,
			status: true,
			signatureRequired: true,
			createdByAdminName: true,
			createdAt: true,
			decidedAt: true,
			decidedByName: true,
			decisionNote: true,
			updatedAt: true,
			editedAfterSigningAt: true,
			editedAfterSigningBy: true,
			signedContent: true,
			user: { select: { fullName: true } },
		},
	});
	// Signatures are large base64 images — only fetch which rows have them
	const ids = rows.map((r) => r.id);
	const [empSigned, adminSigned] = await Promise.all([
		prismaClient.leaveRequest.findMany({ where: { id: { in: ids }, employeeSignatureBase64: { not: null } }, select: { id: true } }),
		prismaClient.leaveRequest.findMany({ where: { id: { in: ids }, adminSignatureBase64: { not: null } }, select: { id: true } }),
	]);
	const empSet = new Set(empSigned.map((r) => r.id));
	const adminSet = new Set(adminSigned.map((r) => r.id));
	const fmt = (d: Date) => d.toLocaleString("en-GB", { timeZone: "Asia/Dubai", dateStyle: "medium", timeStyle: "short" });
	return rows.map((r) => ({
		id: r.id,
		userId: r.userId,
		employeeName: r.user.fullName,
		type: r.type,
		startDate: r.startDate,
		endDate: r.endDate,
		days: r.days,
		reason: r.reason,
		status: r.status,
		signatureRequired: r.signatureRequired,
		hasEmployeeSignature: empSet.has(r.id),
		hasAdminSignature: adminSet.has(r.id),
		createdByAdminName: r.createdByAdminName,
		requestedAt: fmt(r.createdAt),
		decidedAt: r.decidedAt ? fmt(r.decidedAt) : null,
		decidedByName: r.decidedByName,
		decisionNote: r.decisionNote,
		/** ISO timestamp the edit form sends back, so an edit of a row that changed since is refused. */
		updatedAt: r.updatedAt.toISOString(),
		editedAfterSigning: r.editedAfterSigningAt ? { at: fmt(r.editedAfterSigningAt), by: r.editedAfterSigningBy ?? "", original: r.signedContent ?? "" } : null,
	}));
}

/**
 * Approved leave days within a "YYYY-MM" month, keyed `${userId}|${date}` → leave type.
 * Used to mark leave on the attendance sheet, employee tab and exports.
 */
export async function getApprovedLeaveDays(month: string, userId?: number): Promise<Record<string, string>> {
	const monthStart = `${month}-01`;
	const monthEnd = `${month}-31`; // string compare: any real day of the month is <= "-31"
	const leaves = await prismaClient.leaveRequest.findMany({
		where: { status: "APPROVED", startDate: { lte: monthEnd }, endDate: { gte: monthStart }, ...(userId ? { userId } : {}) },
		select: { userId: true, type: true, startDate: true, endDate: true },
	});
	const days: Record<string, string> = {};
	for (const l of leaves) {
		for (const date of leaveDates(l.startDate, l.endDate)) {
			if (date.startsWith(month)) days[`${l.userId}|${date}`] = l.type;
		}
	}
	return days;
}
