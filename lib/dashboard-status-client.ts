"use client";
// Browser-side store for GET /api/dashboard/status (notification bell + warehouse
// sidebar badges). One request feeds every subscriber; overlapping refreshes share it.
// The bell (`NotificationBell`, in every role's header) drives it with
// `useDashboardStatusPolling()`: on load, every 60 s while visible, on window focus,
// after the notifications change and after every page change.
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import type { NotificationRow } from "@/app/(auth)/dashboard/components/notification-actions";
import { NOTIFICATIONS_CHANGED_EVENT } from "@/app/(auth)/dashboard/components/NotificationParts";

export interface DashboardStatus {
	unread: number;
	latest: NotificationRow[];
	/** null for roles without warehouse badges */
	badges: { lowStock: number; returns: number } | null;
}

const POLL_MS = 60_000;

let current: DashboardStatus | null = null;
let inflight: Promise<void> | null = null;
const subscribers = new Set<(s: DashboardStatus) => void>();
/**
 * Notifications the user opened whose "mark read" may not be saved yet. A response
 * that was read from the database before the save landed would show them unread
 * again, so they are shown read until a request started after the save comes back.
 */
const readNotSaved = new Set<number>();

function publish(status: DashboardStatus) {
	let unread = status.unread;
	const latest = status.latest.map((n) => {
		if (n.read || !readNotSaved.has(n.id)) return n;
		unread -= 1;
		return { ...n, read: true };
	});
	const shown = { ...status, unread: Math.max(0, unread), latest };
	current = shown;
	subscribers.forEach((fn) => fn(shown));
}

/** Fetch the status now (joins a request already running). Errors keep the last values. */
export function refreshDashboardStatus(): Promise<void> {
	if (inflight) return inflight;
	inflight = fetch("/api/dashboard/status", { cache: "no-store", credentials: "same-origin" })
		.then(async (res) => {
			if (!res.ok) return; // signed out / server error — keep what we have
			publish((await res.json()) as DashboardStatus);
		})
		.catch(() => {
			// offline — keep what we have
		})
		.finally(() => {
			inflight = null;
		});
	return inflight;
}

/** Fetch again after a change was saved: waits for a request that started before the save, then starts a new one. */
async function refreshAfterSave(): Promise<void> {
	if (inflight) await inflight;
	await refreshDashboardStatus();
}

/** Show one notification as read at once; call `notificationReadSaved` when the server action has finished. */
export function markNotificationReadLocally(id: number): void {
	readNotSaved.add(id);
	if (current) publish(current);
}

/** The "mark read" action for `id` finished (or failed): drop the local override and load the real state. */
export async function notificationReadSaved(id: number): Promise<void> {
	if (inflight) await inflight;
	readNotSaved.delete(id);
	await refreshDashboardStatus();
}

/** "Mark all as read" was saved: show everything read and reload. */
export function allNotificationsReadSaved(): Promise<void> {
	if (current) publish({ ...current, unread: 0, latest: current.latest.map((n) => ({ ...n, read: true })) });
	return refreshAfterSave();
}

/** The latest status (null until the first response). */
export function useDashboardStatus(): DashboardStatus | null {
	const [status, setStatus] = useState<DashboardStatus | null>(current);
	useEffect(() => {
		subscribers.add(setStatus);
		if (current) setStatus(current);
		return () => {
			subscribers.delete(setStatus);
		};
	}, []);
	return status;
}

/** Keeps the status fresh. Mount exactly once per page (the notification bell does). */
export function useDashboardStatusPolling(): void {
	const pathname = usePathname();
	const firstPath = useRef(true);

	useEffect(() => {
		refreshDashboardStatus();
		const timer = window.setInterval(() => {
			if (document.visibilityState === "visible") refreshDashboardStatus();
		}, POLL_MS);
		const onFocus = () => refreshDashboardStatus();
		// fired by the notifications page after it saved a change
		const onSaved = () => refreshAfterSave();
		window.addEventListener("focus", onFocus);
		window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, onSaved);
		return () => {
			window.clearInterval(timer);
			window.removeEventListener("focus", onFocus);
			window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, onSaved);
		};
	}, []);

	// The sidebar no longer reloads with every page, so its badges refresh after each page change.
	useEffect(() => {
		if (firstPath.current) {
			firstPath.current = false;
			return;
		}
		refreshDashboardStatus();
	}, [pathname]);
}
