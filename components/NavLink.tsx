"use client";
// A Next.js <Link> for menus (the sidebars): opens the page without reloading the
// whole app, and prefetches it only when the pointer rests on it / it gets focus /
// a finger touches it — not for every link that is on screen. Viewport prefetching
// would make ~35 server calls on every page view just for the sidebar.
import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

type Props = Omit<React.ComponentProps<typeof Link>, "href" | "prefetch"> & { href: string };

export function NavLink({ href, onMouseEnter, onFocus, onTouchStart, ...props }: Props) {
	const router = useRouter();
	// Next keeps prefetched pages in its own cache and skips a fresh one, so hovering again is cheap.
	const prefetch = () => router.prefetch(href);
	return (
		<Link
			{...props}
			href={href}
			prefetch={false}
			onMouseEnter={(e) => {
				prefetch();
				onMouseEnter?.(e);
			}}
			onFocus={(e) => {
				prefetch();
				onFocus?.(e);
			}}
			onTouchStart={(e) => {
				prefetch();
				onTouchStart?.(e);
			}}
		/>
	);
}
