// Employee inquiries and suggestions: shared (client + server) labels, limits, validation and paths.
// Senders: technicians (EMPLOYEE) and the INVENTORY_MANAGER. Recipients: ADMIN and HR_MANAGER.
// See docs/ARCHITECTURE.md, "Employee inquiries".
import { z } from "zod";
import type { Role } from "@/app/generated/prisma";

export const INQUIRY_SENDER_ROLES = ["EMPLOYEE", "INVENTORY_MANAGER"] as const satisfies readonly Role[];
export const INQUIRY_RECIPIENT_ROLES = ["ADMIN", "HR_MANAGER"] as const satisfies readonly Role[];

export const INQUIRY_TYPES = ["INQUIRY", "SUGGESTION"] as const;
export type InquiryType = (typeof INQUIRY_TYPES)[number];
export const INQUIRY_STATUSES = ["OPEN", "ANSWERED", "CLOSED"] as const;
export type InquiryStatus = (typeof INQUIRY_STATUSES)[number];

/** Same limits as the DB CHECK constraints (migration 20261219120000_employee_inquiries). */
export const INQUIRY_SUBJECT_MAX = 150;
export const INQUIRY_TEXT_MAX = 2000;

export const INQUIRY_TYPE_LABELS: Record<InquiryType, string> = { INQUIRY: "Inquiry", SUGGESTION: "Suggestion" };
export const INQUIRY_STATUS_LABELS: Record<InquiryStatus, string> = { OPEN: "Open", ANSWERED: "Answered", CLOSED: "Closed" };

/** Badge colours (UI standard): open = blue, answered = green, closed = grey. */
export const INQUIRY_STATUS_STYLES: Record<InquiryStatus, string> = {
	OPEN: "bg-blue-100 text-blue-800 hover:bg-blue-100",
	ANSWERED: "bg-green-100 text-green-800 hover:bg-green-100",
	CLOSED: "bg-gray-100 text-gray-700 hover:bg-gray-100",
};
export const INQUIRY_TYPE_STYLES: Record<InquiryType, string> = {
	INQUIRY: "bg-amber-100 text-amber-800 hover:bg-amber-100",
	SUGGESTION: "bg-purple-100 text-purple-800 hover:bg-purple-100",
};

export function senderRoleLabel(role: Role | string): string {
	if (role === "EMPLOYEE") return "Technician";
	if (role === "INVENTORY_MANAGER") return "Inventory Manager";
	if (role === "HR_MANAGER") return "HR Manager";
	if (role === "ADMIN") return "Admin";
	return String(role);
}

/** The sender's form (client and server use the same schema). */
export const newInquirySchema = z.object({
	type: z.enum(INQUIRY_TYPES, { required_error: "Choose Inquiry or Suggestion." }),
	subject: z
		.string()
		.trim()
		.min(3, "Subject must be at least 3 characters.")
		.max(INQUIRY_SUBJECT_MAX, `Subject must be at most ${INQUIRY_SUBJECT_MAX} characters.`),
	message: z
		.string()
		.trim()
		.min(5, "Message must be at least 5 characters.")
		.max(INQUIRY_TEXT_MAX, `Message must be at most ${INQUIRY_TEXT_MAX} characters.`),
});
export type NewInquiryInput = z.infer<typeof newInquirySchema>;

/** The admin / HR manager reply form. An empty reply is allowed only while there is none yet (status-only change). */
export const inquiryReplySchema = z.object({
	reply: z.string().trim().max(INQUIRY_TEXT_MAX, `Reply must be at most ${INQUIRY_TEXT_MAX} characters.`),
	status: z.enum(INQUIRY_STATUSES, { required_error: "Choose a status." }),
});
export type InquiryReplyInput = z.infer<typeof inquiryReplySchema>;

/** Where each role reads inquiries: the sender's own list, or the recipients' inbox. */
export function inquiriesPathForRole(role: Role | string): string | null {
	switch (role) {
		case "ADMIN":
			return "/dashboard/admin/hr/inquiries";
		case "HR_MANAGER":
			return "/dashboard/hr_manager/inquiries";
		case "INVENTORY_MANAGER":
			return "/dashboard/inventory_manager/inquiries";
		case "EMPLOYEE":
			return "/dashboard/employee/inquiries";
		default:
			return null;
	}
}

/** Fixed English messages the inquiry screens show (Arabic in lib/messages-ar.ts). */
export const INQUIRY_MESSAGES = {
	sent: "Your message was sent. You will be notified when it is answered.",
	deleted: "Message deleted.",
	saved: "Reply saved.",
	statusSaved: "Status updated.",
	nothingChanged: "Nothing changed.",
	notFound: "This message no longer exists.",
	cannotDelete: "Only an open message without a reply can be deleted.",
	staleEdit: "Someone else changed this message while you had it open. Reload the page and try again.",
	replyRequiredForAnswered: "Write a reply before marking the message Answered.",
	replyCannotBeRemoved: "A reply cannot be removed, only edited.",
	failed: "Something went wrong. Please try again.",
	unauthorized: "Unauthorized. Please log in.",
} as const;
