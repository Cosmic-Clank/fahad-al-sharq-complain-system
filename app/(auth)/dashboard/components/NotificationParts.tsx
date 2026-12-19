"use client";

import * as React from "react";
import { Bell, ClipboardList, MessageSquare, MessageSquareReply, PackageMinus, Undo2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { notificationTypeInfo } from "@/lib/notification-types";

const TONE_STYLES = {
	info: "bg-blue-100 text-blue-700",
	warning: "bg-amber-100 text-amber-700",
	danger: "bg-red-100 text-red-700",
	success: "bg-green-100 text-green-700",
} as const;

const TYPE_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
	LOW_STOCK: PackageMinus,
	INVENTORY_REQUEST: ClipboardList,
	INVENTORY_RETURN: Undo2,
	EMPLOYEE_INQUIRY: MessageSquare,
	INQUIRY_REPLY: MessageSquareReply,
};

/** Round icon for a notification, coloured by its type. */
export function NotificationIcon({ type, className }: { type: string; className?: string }) {
	const Icon = TYPE_ICONS[type] ?? Bell;
	return (
		<span className={cn("mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full", TONE_STYLES[notificationTypeInfo(type).tone], className)}>
			<Icon className='h-4 w-4' />
		</span>
	);
}

/** Fired when notifications are marked read outside the bell, so the bell's count updates at once. */
export const NOTIFICATIONS_CHANGED_EVENT = "notifications-changed";

export function announceNotificationsChanged() {
	window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
}

/** "just now", "5 min ago", "3 h ago", "2 days ago", then the date. */
export function timeAgo(iso: string, now = Date.now()): string {
	const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
	if (seconds < 60) return "just now";
	const minutes = Math.round(seconds / 60);
	if (minutes < 60) return `${minutes} min ago`;
	const hours = Math.round(minutes / 60);
	if (hours < 24) return `${hours} h ago`;
	const days = Math.round(hours / 24);
	if (days < 7) return `${days} day${days === 1 ? "" : "s"} ago`;
	return new Date(iso).toLocaleDateString("en-GB", { timeZone: "Asia/Dubai", day: "numeric", month: "short", year: "numeric" });
}
