"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useNavRouter } from "@/lib/use-nav-router";
import { CheckCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/lib/notify";
import { cn } from "@/lib/utils";
import { notificationTypeInfo } from "@/lib/notification-types";
import { markAllNotificationsRead, markNotificationRead, type NotificationRow } from "./notification-actions";
import { announceNotificationsChanged, NotificationIcon, timeAgo } from "./NotificationParts";

/** One row on the notifications page: click marks it read and opens its link. */
export function NotificationListItem({ n }: { n: NotificationRow }) {
	const router = useNavRouter();
	const [read, setRead] = React.useState(n.read);
	// "5 min ago" depends on the clock, so it is filled in after hydration
	const [ago, setAgo] = React.useState<string | null>(null);
	React.useEffect(() => setAgo(timeAgo(n.createdAt)), [n.createdAt]);

	// Open the link at once and save "read" in the background (it used to wait for the
	// save first, so the click looked ignored for a while).
	const open = async () => {
		if (n.link) router.push(n.link);
		if (!read) {
			setRead(true);
			try {
				await markNotificationRead(n.id);
			} finally {
				announceNotificationsChanged();
			}
		}
		if (!n.link) router.refresh();
	};

	return (
		<button type='button' onClick={open} className={cn("w-full text-left flex gap-3 px-4 py-3 border-b last:border-b-0 hover:bg-gray-50", !read && "bg-blue-50/60")}>
			<NotificationIcon type={n.type} />
			<span className='flex-1 min-w-0'>
				<span className='flex flex-wrap items-baseline gap-x-2'>
					<span className={cn("text-sm", !read ? "font-semibold text-gray-900" : "text-gray-700")}>{n.title}</span>
					<span className='text-[11px] uppercase tracking-wide text-gray-400'>{notificationTypeInfo(n.type).label}</span>
				</span>
				{n.message && <span className='block text-sm text-gray-600'>{n.message}</span>}
				<span className='block text-xs text-gray-400 mt-0.5'>
					{n.createdAtLabel}
					{ago && ` · ${ago}`}
				</span>
			</span>
			{!read && <span className='mt-1.5 h-2 w-2 shrink-0 rounded-full bg-blue-600' aria-label='Unread' />}
		</button>
	);
}

export function MarkAllReadButton() {
	const router = useRouter();
	const [busy, setBusy] = React.useState(false);
	const click = async () => {
		setBusy(true);
		try {
			const result = await markAllNotificationsRead();
			if (result.success) {
				toast.success(result.message);
				announceNotificationsChanged();
				router.refresh();
			} else {
				toast.error(result.message);
			}
		} finally {
			setBusy(false);
		}
	};
	return (
		<Button variant='outline' size='sm' className='gap-1' onClick={click} disabled={busy}>
			<CheckCheck className='h-4 w-4' /> Mark all as read
		</Button>
	);
}
