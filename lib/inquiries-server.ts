// Server-only core of the employee inquiry actions (docs/ARCHITECTURE.md, "Employee inquiries").
// Each function takes the acting user, already checked by the caller: the "use server" wrappers in
// app/(auth)/dashboard/components/inquiries/actions.ts get it from requireRole / requireHrAccess and never from the client.
// Kept apart from the wrappers so a script can run the same code with a real user (there is no technician login to test with).
import prismaClient from "./prisma";
import type { Actor } from "./authz";
import { logActivity } from "./activity-log";
import { notify } from "./notifications";
import {
	INQUIRY_MESSAGES as M,
	INQUIRY_RECIPIENT_ROLES,
	INQUIRY_SENDER_ROLES,
	INQUIRY_STATUS_LABELS,
	INQUIRY_TYPE_LABELS,
	inquiriesPathForRole,
	inquiryReplySchema,
	newInquirySchema,
	senderRoleLabel,
} from "./inquiries";

export type InquiryResult = { success: boolean; message: string; id?: number; changed?: boolean };

/** Notifications about one message share this key, so they can be removed when the sender deletes it. */
export const inquiryNotificationKey = (id: number) => `EMPLOYEE_INQUIRY-${id}`;

const isSender = (actor: Actor) => (INQUIRY_SENDER_ROLES as readonly string[]).includes(actor.role);
const isRecipient = (actor: Actor) => (INQUIRY_RECIPIENT_ROLES as readonly string[]).includes(actor.role);

/** A technician or the inventory manager sends an inquiry or a suggestion to ADMIN + HR_MANAGER. */
export async function createInquiryAs(actor: Actor, input: unknown): Promise<InquiryResult> {
	if (!isSender(actor)) return { success: false, message: M.unauthorized };
	const parsed = newInquirySchema.safeParse(input);
	if (!parsed.success) return { success: false, message: parsed.error.errors[0].message };
	const { type, subject, message } = parsed.data;

	const inquiry = await prismaClient.employeeInquiry.create({ data: { userId: actor.id, type, subject, message } });
	const who = `${actor.name} (${senderRoleLabel(actor.role)})`;
	await logActivity({
		actorId: actor.id,
		targetUserId: actor.id,
		action: "INQUIRY_CREATE",
		entityType: "EmployeeInquiry",
		entityId: inquiry.id,
		details: `${who} sent ${type === "INQUIRY" ? "an inquiry" : "a suggestion"}: ${subject}`,
	});
	await notify({
		roles: [...INQUIRY_RECIPIENT_ROLES],
		type: "EMPLOYEE_INQUIRY",
		title: `New ${INQUIRY_TYPE_LABELS[type].toLowerCase()}: ${subject}`,
		message: `From ${who}`,
		link: (role) => {
			const base = inquiriesPathForRole(role);
			return base ? `${base}/${inquiry.id}` : null;
		},
		dedupeKey: inquiryNotificationKey(inquiry.id),
	});
	return { success: true, message: M.sent, id: inquiry.id };
}

/** The sender withdraws their own message, only while it is still Open and has no reply. */
export async function deleteInquiryAs(actor: Actor, id: number): Promise<InquiryResult> {
	if (!isSender(actor)) return { success: false, message: M.unauthorized };
	if (!Number.isInteger(id) || id <= 0) return { success: false, message: M.notFound };

	const row = await prismaClient.employeeInquiry.findFirst({ where: { id, userId: actor.id }, select: { subject: true, type: true } });
	if (!row) return { success: false, message: M.notFound };
	// Conditional delete: a reply or status change that lands meanwhile makes it refuse.
	const { count } = await prismaClient.employeeInquiry.deleteMany({ where: { id, userId: actor.id, status: "OPEN", reply: null } });
	if (count === 0) return { success: false, message: M.cannotDelete };

	await prismaClient.notification.deleteMany({ where: { dedupeKey: inquiryNotificationKey(id) } }).catch(() => undefined);
	await logActivity({
		actorId: actor.id,
		targetUserId: actor.id,
		action: "INQUIRY_DELETE",
		entityType: "EmployeeInquiry",
		entityId: id,
		details: `${actor.name} deleted their ${INQUIRY_TYPE_LABELS[row.type].toLowerCase()}: ${row.subject}`,
	});
	return { success: true, message: M.deleted, id };
}

/**
 * ADMIN / HR_MANAGER write or edit the one reply and set the status. `expectedUpdatedAt` is the row's `updatedAt`
 * when the form was opened: if the row changed since (the other recipient replied, the sender deleted it), it is refused.
 */
export async function saveInquiryReplyAs(actor: Actor, id: number, input: unknown, expectedUpdatedAt: string): Promise<InquiryResult> {
	if (!isRecipient(actor)) return { success: false, message: M.unauthorized };
	if (!Number.isInteger(id) || id <= 0) return { success: false, message: M.notFound };
	const parsed = inquiryReplySchema.safeParse(input);
	if (!parsed.success) return { success: false, message: parsed.error.errors[0].message };
	const newReply = parsed.data.reply || null;
	const newStatus = parsed.data.status;

	const row = await prismaClient.employeeInquiry.findUnique({ where: { id }, include: { user: { select: { fullName: true, role: true } } } });
	if (!row) return { success: false, message: M.notFound };
	if (row.updatedAt.toISOString() !== expectedUpdatedAt) return { success: false, message: M.staleEdit };
	if (row.reply && !newReply) return { success: false, message: M.replyCannotBeRemoved };
	if (newStatus === "ANSWERED" && !newReply) return { success: false, message: M.replyRequiredForAnswered };

	const replyChanged = newReply !== row.reply;
	const statusChanged = newStatus !== row.status;
	if (!replyChanged && !statusChanged) return { success: true, changed: false, message: M.nothingChanged, id };

	// Compare-and-set on updatedAt: two recipients saving at once cannot overwrite each other.
	const { count } = await prismaClient.employeeInquiry.updateMany({
		where: { id, updatedAt: row.updatedAt },
		data: {
			status: newStatus,
			...(replyChanged ? { reply: newReply, repliedById: actor.id, repliedByName: actor.name, repliedAt: new Date() } : {}),
		},
	});
	if (count === 0) return { success: false, message: M.staleEdit };

	const sender = `${row.user.fullName} (${senderRoleLabel(row.user.role)})`;
	const statusText = statusChanged ? `, status ${INQUIRY_STATUS_LABELS[row.status]} -> ${INQUIRY_STATUS_LABELS[newStatus]}` : "";
	await logActivity({
		actorId: actor.id,
		targetUserId: row.userId,
		action: replyChanged ? (row.reply ? "INQUIRY_REPLY_EDIT" : "INQUIRY_REPLY") : "INQUIRY_STATUS",
		entityType: "EmployeeInquiry",
		entityId: id,
		details: `${actor.name} ${replyChanged ? (row.reply ? "edited the reply to" : "replied to") : "updated"} ${sender}: ${row.subject}${statusText}`,
	});

	await notify({
		userIds: [row.userId],
		type: "INQUIRY_REPLY",
		title: replyChanged
			? `${row.reply ? "Reply updated" : "New reply"}: ${row.subject}`
			: `Your ${INQUIRY_TYPE_LABELS[row.type].toLowerCase()} is now ${INQUIRY_STATUS_LABELS[newStatus]}: ${row.subject}`,
		message: replyChanged && newReply ? newReply.slice(0, 300) : `Status: ${INQUIRY_STATUS_LABELS[newStatus]}`,
		link: (role) => {
			const base = inquiriesPathForRole(role);
			return base ? `${base}#inquiry-${id}` : null;
		},
	});
	return { success: true, changed: true, message: replyChanged ? M.saved : M.statusSaved, id };
}
