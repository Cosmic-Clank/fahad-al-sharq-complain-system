"use server";
// Employee inquiries and suggestions (docs/ARCHITECTURE.md, "Employee inquiries").
// Thin wrappers: the caller is checked here and passed on; the work is in lib/inquiries-server.ts.
// Senders (technician, inventory manager) only ever touch their own rows; ADMIN and HR_MANAGER reply and set the status.

import { revalidatePath } from "next/cache";
import { requireHrAccess, requireRole } from "@/lib/authz";
import { INQUIRY_MESSAGES as M, INQUIRY_RECIPIENT_ROLES, INQUIRY_SENDER_ROLES, inquiriesPathForRole, type InquiryReplyInput, type NewInquiryInput } from "@/lib/inquiries";
import { createInquiryAs, deleteInquiryAs, saveInquiryReplyAs, type InquiryResult } from "@/lib/inquiries-server";

function revalidateInquiryPages(id?: number) {
	for (const role of [...INQUIRY_SENDER_ROLES, ...INQUIRY_RECIPIENT_ROLES]) {
		const base = inquiriesPathForRole(role);
		if (!base) continue;
		revalidatePath(base);
		if (id && (role === "ADMIN" || role === "HR_MANAGER")) revalidatePath(`${base}/${id}`);
	}
}

async function run(task: () => Promise<InquiryResult>, label: string): Promise<InquiryResult> {
	try {
		const result = await task();
		if (result.success && result.changed !== false) revalidateInquiryPages(result.id);
		return result;
	} catch (error) {
		console.error(`Error (${label}):`, error);
		return { success: false, message: M.failed };
	}
}

/** A technician or the inventory manager sends an inquiry or a suggestion to ADMIN + HR_MANAGER. */
export async function createInquiry(input: NewInquiryInput): Promise<InquiryResult> {
	const actor = await requireRole([...INQUIRY_SENDER_ROLES]);
	if (!actor) return { success: false, message: M.unauthorized };
	return run(() => createInquiryAs(actor, input), "create inquiry");
}

/** The sender deletes their own message, only while it is still Open and has no reply. */
export async function deleteMyInquiry(id: number): Promise<InquiryResult> {
	const actor = await requireRole([...INQUIRY_SENDER_ROLES]);
	if (!actor) return { success: false, message: M.unauthorized };
	return run(() => deleteInquiryAs(actor, id), "delete inquiry");
}

/** ADMIN / HR_MANAGER write or edit the reply and set the status (refused if the row changed since `expectedUpdatedAt`). */
export async function saveInquiryReply(id: number, input: InquiryReplyInput, expectedUpdatedAt: string): Promise<InquiryResult> {
	const actor = await requireHrAccess();
	if (!actor) return { success: false, message: M.unauthorized };
	return run(() => saveInquiryReplyAs(actor, id, input, expectedUpdatedAt), "save inquiry reply");
}
