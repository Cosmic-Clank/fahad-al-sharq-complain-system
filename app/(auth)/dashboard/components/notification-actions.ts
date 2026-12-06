"use server";

import prismaClient from "@/lib/prisma";
import { requireRole } from "@/lib/authz";
import { NOTIFICATION_MESSAGES } from "@/lib/notification-types";

// Every signed-in role has notifications; each user only ever sees and changes their own.
const ALL_ROLES = ["ADMIN", "EMPLOYEE", "INVENTORY_MANAGER", "HR_MANAGER"] as const;
const PAGE_SIZE = 30;
const DUBAI_OFFSET_MS = 4 * 60 * 60 * 1000;

export interface NotificationRow {
	id: number;
	type: string;
	title: string;
	message: string | null;
	link: string | null;
	read: boolean;
	/** ISO time, for "5 min ago" in the browser */
	createdAt: string;
	/** "YYYY-MM-DD HH:mm" Dubai */
	createdAtLabel: string;
}

function currentUser() {
	return requireRole([...ALL_ROLES]);
}

function toRow(n: { id: number; type: string; title: string; message: string | null; link: string | null; readAt: Date | null; createdAt: Date }): NotificationRow {
	return {
		id: n.id,
		type: n.type,
		title: n.title,
		message: n.message,
		link: n.link,
		read: n.readAt !== null,
		createdAt: n.createdAt.toISOString(),
		createdAtLabel: new Date(n.createdAt.getTime() + DUBAI_OFFSET_MS).toISOString().replace("T", " ").slice(0, 16),
	};
}

/** For the bell: unread count and the latest few. */
export async function getNotificationSummary(): Promise<{ unread: number; latest: NotificationRow[] }> {
	const user = await currentUser();
	if (!user) return { unread: 0, latest: [] };
	const [unread, latest] = await Promise.all([
		prismaClient.notification.count({ where: { userId: user.id, readAt: null } }),
		prismaClient.notification.findMany({ where: { userId: user.id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 8 }),
	]);
	return { unread, latest: latest.map(toRow) };
}

/** For the notifications page. */
export async function getNotificationPage(filter: "all" | "unread", page: number): Promise<{ rows: NotificationRow[]; total: number; unread: number; page: number; pages: number }> {
	const user = await currentUser();
	if (!user) return { rows: [], total: 0, unread: 0, page: 1, pages: 1 };
	const where = { userId: user.id, ...(filter === "unread" ? { readAt: null } : {}) };
	const [total, unread] = await Promise.all([prismaClient.notification.count({ where }), prismaClient.notification.count({ where: { userId: user.id, readAt: null } })]);
	const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
	const current = Math.min(Math.max(1, Math.floor(page) || 1), pages);
	const rows = await prismaClient.notification.findMany({
		where,
		orderBy: [{ createdAt: "desc" }, { id: "desc" }],
		skip: (current - 1) * PAGE_SIZE,
		take: PAGE_SIZE,
	});
	return { rows: rows.map(toRow), total, unread, page: current, pages };
}

export async function markNotificationRead(id: number): Promise<{ success: boolean }> {
	const user = await currentUser();
	if (!user || !Number.isInteger(id) || id <= 0) return { success: false };
	// userId in the filter: a user can only mark their own
	await prismaClient.notification.updateMany({ where: { id, userId: user.id, readAt: null }, data: { readAt: new Date() } });
	return { success: true };
}

export async function markAllNotificationsRead(): Promise<{ success: boolean; message: string }> {
	const user = await currentUser();
	if (!user) return { success: false, message: "Unauthorized. Please log in." };
	try {
		await prismaClient.notification.updateMany({ where: { userId: user.id, readAt: null }, data: { readAt: new Date() } });
		return { success: true, message: NOTIFICATION_MESSAGES.allRead };
	} catch (error) {
		console.error("Error marking notifications read:", error);
		return { success: false, message: NOTIFICATION_MESSAGES.failed };
	}
}
