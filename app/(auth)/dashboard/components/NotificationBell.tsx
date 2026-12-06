"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, CheckCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "@/lib/notify";
import { cn } from "@/lib/utils";
import { getNotificationSummary, markAllNotificationsRead, markNotificationRead, type NotificationRow } from "./notification-actions";
import { NOTIFICATIONS_CHANGED_EVENT, NotificationIcon, timeAgo } from "./NotificationParts";

/** How often the bell checks for new notifications while the page is visible. */
const POLL_MS = 60_000;

/** Bell in the dashboard header: unread count, latest notifications, link to the full list. */
export default function NotificationBell({ base }: { base: string }) {
	const router = useRouter();
	const [open, setOpen] = React.useState(false);
	const [unread, setUnread] = React.useState(0);
	const [latest, setLatest] = React.useState<NotificationRow[]>([]);
	const [loaded, setLoaded] = React.useState(false);

	const refresh = React.useCallback(async () => {
		try {
			const s = await getNotificationSummary();
			setUnread(s.unread);
			setLatest(s.latest);
			setLoaded(true);
		} catch {
			// offline or signed out — keep what we have
		}
	}, []);

	React.useEffect(() => {
		refresh();
		const timer = setInterval(() => {
			if (document.visibilityState === "visible") refresh();
		}, POLL_MS);
		const onFocus = () => refresh();
		window.addEventListener("focus", onFocus);
		window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, onFocus);
		return () => {
			clearInterval(timer);
			window.removeEventListener("focus", onFocus);
			window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, onFocus);
		};
	}, [refresh]);

	React.useEffect(() => {
		if (open) refresh();
	}, [open, refresh]);

	const openNotification = async (n: NotificationRow) => {
		if (!n.read) {
			setLatest((list) => list.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
			setUnread((u) => Math.max(0, u - 1));
			await markNotificationRead(n.id);
		}
		if (n.link) {
			setOpen(false);
			router.push(n.link);
		}
	};

	const markAll = async () => {
		const result = await markAllNotificationsRead();
		if (result.success) {
			setUnread(0);
			setLatest((list) => list.map((x) => ({ ...x, read: true })));
		} else {
			toast.error(result.message);
		}
	};

	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				<Button variant='ghost' size='icon' className='relative' aria-label={unread > 0 ? `Notifications (${unread} unread)` : "Notifications"}>
					<Bell className='h-5 w-5' />
					{unread > 0 && (
						<span className='absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-semibold leading-[18px] text-center' translate='no'>
							{unread > 99 ? "99+" : unread}
						</span>
					)}
				</Button>
			</PopoverTrigger>
			<PopoverContent align='end' className='w-[360px] max-w-[calc(100vw-1rem)] p-0'>
				<div className='flex items-center justify-between px-4 py-3 border-b'>
					<span className='font-semibold'>Notifications</span>
					{unread > 0 && (
						<button type='button' onClick={markAll} className='inline-flex items-center gap-1 text-xs text-primary hover:underline'>
							<CheckCheck className='h-3.5 w-3.5' /> Mark all as read
						</button>
					)}
				</div>
				<div className='max-h-[420px] overflow-y-auto'>
					{!loaded ? (
						<p className='px-4 py-8 text-center text-sm text-gray-500'>Loading...</p>
					) : latest.length === 0 ? (
						<p className='px-4 py-8 text-center text-sm text-gray-500'>No notifications yet.</p>
					) : (
						latest.map((n) => (
							<button
								key={n.id}
								type='button'
								onClick={() => openNotification(n)}
								className={cn("w-full text-left flex gap-3 px-4 py-3 border-b last:border-b-0 hover:bg-gray-50", !n.read && "bg-blue-50/60")}>
								<NotificationIcon type={n.type} />
								<span className='flex-1 min-w-0'>
									<span className={cn("block text-sm", !n.read ? "font-semibold text-gray-900" : "text-gray-700")}>{n.title}</span>
									{n.message && <span className='block text-xs text-gray-600 line-clamp-2'>{n.message}</span>}
									<span className='block text-[11px] text-gray-400 mt-0.5'>{timeAgo(n.createdAt)}</span>
								</span>
								{!n.read && <span className='mt-1.5 h-2 w-2 shrink-0 rounded-full bg-blue-600' aria-label='Unread' />}
							</button>
						))
					)}
				</div>
				<Link href={`${base}/notifications`} onClick={() => setOpen(false)} className='block border-t px-4 py-2.5 text-center text-sm font-medium text-primary hover:bg-gray-50'>
					View all notifications
				</Link>
			</PopoverContent>
		</Popover>
	);
}
