import React from "react";
import Link from "next/link";
import { Bell } from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { getNotificationPage } from "./notification-actions";
import { MarkAllReadButton, NotificationListItem } from "./NotificationsClient";

/** Shared server component: the signed-in user's notifications. Rendered by every role's /notifications page. */
export default async function NotificationsPage({ base, filter, page }: { base: string; filter: "all" | "unread"; page: number }) {
	const data = await getNotificationPage(filter, page);
	const href = (f: "all" | "unread", p = 1) => {
		const q = new URLSearchParams();
		if (f === "unread") q.set("filter", "unread");
		if (p > 1) q.set("page", String(p));
		const s = q.toString();
		return `${base}/notifications${s ? `?${s}` : ""}`;
	};

	return (
		<div className='p-4 space-y-4 max-w-3xl'>
			<div className='p-6 bg-white rounded-sm border-t-4 border-primary flex flex-wrap items-center justify-between gap-3'>
				<div>
					<div className='flex items-center gap-2'>
						<Bell className='h-6 w-6 text-primary' />
						<h1 className='text-3xl font-bold'>Notifications</h1>
					</div>
					<p className='text-gray-600 mt-1'>Alerts meant for you. Click one to open what it is about.</p>
				</div>
				{data.unread > 0 && <MarkAllReadButton />}
			</div>

			<div className='flex gap-2'>
				{(["all", "unread"] as const).map((f) => (
					<Link
						key={f}
						href={href(f)}
						className={cn("rounded-full border px-3 py-1 text-sm", f === filter ? "bg-primary text-primary-foreground border-primary" : "bg-white hover:bg-gray-50")}>
						{f === "all" ? "All" : `Unread (${data.unread})`}
					</Link>
				))}
			</div>

			<Card className='p-0 overflow-hidden gap-0'>
				{data.rows.length === 0 ? (
					<p className='px-4 py-10 text-center text-sm text-gray-500'>{filter === "unread" ? "No unread notifications." : "No notifications yet."}</p>
				) : (
					data.rows.map((n) => <NotificationListItem key={n.id} n={n} />)
				)}
			</Card>

			{data.pages > 1 && (
				<div className='flex items-center justify-between text-sm'>
					{data.page > 1 ? (
						<Link href={href(filter, data.page - 1)} className='text-primary hover:underline'>
							← Newer
						</Link>
					) : (
						<span />
					)}
					<span className='text-gray-500'>
						Page {data.page} of {data.pages}
					</span>
					{data.page < data.pages ? (
						<Link href={href(filter, data.page + 1)} className='text-primary hover:underline'>
							Older →
						</Link>
					) : (
						<span />
					)}
				</div>
			)}
		</div>
	);
}
