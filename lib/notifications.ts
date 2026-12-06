// Server-only: send in-app notifications.
//
// Who sees a notification is decided when it is sent: pass the roles (and/or
// specific user ids) allowed to see it, and one row is written per matching user.
// A user only ever reads their own rows, so a notification meant for admins never
// reaches an employee, and a later role change doesn't expose old ones.
//
//   await notify({
//     roles: ["ADMIN", "INVENTORY_MANAGER"],
//     type: "LOW_STOCK",
//     title: `Low stock: ${item.itemName}`,
//     message: "2 pcs left (minimum 5)",
//     link: (role) => `${inventoryBaseForRole(role)}/low-stock`,
//     dedupeKey: `LOW_STOCK-${item.id}`,
//   });
//
// Like logActivity, notify never throws: a failed notification must not break the
// action that triggered it. Call it after the write it describes has succeeded.
import prismaClient from "./prisma";
import type { Role } from "@/app/generated/prisma";

/** Read notifications older than this are pruned when new ones are sent. */
const KEEP_READ_DAYS = 180;

export interface NotifyInput {
	/** Every user with one of these roles gets it */
	roles?: Role[];
	/** These users get it too (e.g. the employee whose request was approved) */
	userIds?: number[];
	/** Skip this user, typically whoever caused the event */
	excludeUserId?: number | null;
	/** Kind of event, see NOTIFICATION_TYPES in lib/notification-types.ts */
	type: string;
	title: string;
	message?: string | null;
	/** Page to open on click: a path, or a function building it for each recipient's role */
	link?: string | null | ((role: Role) => string | null);
	/** While a notification with this key exists for a user, it isn't sent to them again */
	dedupeKey?: string | null;
}

/** Only in-app paths are stored, so a notification can never send someone off-site. */
function safeLink(link: string | null | undefined): string | null {
	return link && link.startsWith("/") && !link.startsWith("//") ? link.slice(0, 500) : null;
}

/** Sends the notification to every allowed user. Returns how many were created. */
export async function notify(input: NotifyInput): Promise<number> {
	try {
		const roles = input.roles ?? [];
		const ids = (input.userIds ?? []).filter((id) => Number.isInteger(id) && id > 0);
		if (roles.length === 0 && ids.length === 0) return 0;

		const recipients = await prismaClient.user.findMany({
			where: {
				OR: [...(roles.length ? [{ role: { in: roles } }] : []), ...(ids.length ? [{ id: { in: ids } }] : [])],
				...(input.excludeUserId ? { id: { not: input.excludeUserId } } : {}),
			},
			select: { id: true, role: true },
		});
		if (recipients.length === 0) return 0;

		const title = input.title.trim().slice(0, 200);
		const message = input.message?.trim().slice(0, 1000) || null;
		const result = await prismaClient.notification.createMany({
			data: recipients.map((r) => ({
				userId: r.id,
				type: input.type,
				title,
				message,
				link: safeLink(typeof input.link === "function" ? input.link(r.role) : input.link),
				dedupeKey: input.dedupeKey ?? null,
			})),
			skipDuplicates: true, // (userId, dedupeKey) already notified
		});

		await prismaClient.notification
			.deleteMany({ where: { readAt: { lt: new Date(Date.now() - KEEP_READ_DAYS * 24 * 60 * 60 * 1000) } } })
			.catch(() => undefined);
		return result.count;
	} catch (error) {
		console.error("Failed to send notification:", error);
		return 0;
	}
}

/**
 * The condition behind `dedupeKey` is over (e.g. the item was restocked): existing
 * notifications stay in everyone's list, but the key is freed so it can fire again.
 */
export async function resolveNotifications(dedupeKey: string): Promise<void> {
	try {
		await prismaClient.notification.updateMany({ where: { dedupeKey }, data: { dedupeKey: null } });
	} catch (error) {
		console.error("Failed to resolve notifications:", error);
	}
}
