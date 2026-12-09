"use client";
// Thin bar at the top of the window while a page is loading, so every click that
// opens another page shows at once that it registered (the server can take a moment).
// Starts on: a click on a link to another page of this site (caught here), or
// `useNavRouter().push/replace`. Ends when the URL changes, or after a safety timeout.
import React, { Suspense, useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { isOtherPageOfThisSite, onNavigationStart, startNavigationProgress } from "@/lib/navigation-progress";

type Phase = "idle" | "start" | "loading" | "done";

/** Give up after this long (a navigation that never commits must not leave the bar running). */
const SAFETY_TIMEOUT_MS = 30_000;

function linkTarget(event: MouseEvent): string | null {
	if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
	const anchor = (event.target as Element | null)?.closest?.("a");
	if (!anchor) return null;
	const href = anchor.getAttribute("href");
	if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:")) return null;
	if (anchor.hasAttribute("download")) return null;
	const target = anchor.getAttribute("target");
	if (target && target !== "_self") return null;
	return anchor.href;
}

function ProgressBar() {
	const pathname = usePathname();
	const searchParams = useSearchParams();
	const url = `${pathname}?${searchParams.toString()}`;
	const [phase, setPhase] = useState<Phase>("idle");
	const lastUrl = useRef(url);
	const timers = useRef<number[]>([]);

	const clearTimers = () => {
		timers.current.forEach((t) => window.clearTimeout(t));
		timers.current = [];
	};

	const finish = React.useCallback(() => {
		clearTimers();
		document.documentElement.classList.remove("nav-pending");
		setPhase((p) => (p === "idle" ? p : "done"));
		timers.current.push(window.setTimeout(() => setPhase("idle"), 400));
	}, []);

	// Start: navigation signals + clicks on links to other pages of this site.
	useEffect(() => {
		const start = () => {
			clearTimers();
			document.documentElement.classList.add("nav-pending");
			setPhase("start");
			// next frame: let the bar render at 0 width, then animate towards 85 %
			timers.current.push(window.setTimeout(() => setPhase("loading"), 20));
			timers.current.push(window.setTimeout(finish, SAFETY_TIMEOUT_MS));
		};
		const onClick = (event: MouseEvent) => {
			const href = linkTarget(event);
			if (href && isOtherPageOfThisSite(href)) startNavigationProgress(href);
		};
		const off = onNavigationStart(start);
		document.addEventListener("click", onClick, true);
		return () => {
			off();
			document.removeEventListener("click", onClick, true);
			clearTimers();
		};
	}, [finish]);

	// End: the URL changed (the new page has been committed).
	useEffect(() => {
		if (url === lastUrl.current) return;
		lastUrl.current = url;
		finish();
	}, [url, finish]);

	if (phase === "idle") return null;
	const width = phase === "start" ? "0%" : phase === "loading" ? "85%" : "100%";
	const transition = phase === "start" ? "none" : phase === "loading" ? "width 8s cubic-bezier(0.1, 0.7, 0.2, 1)" : "width 150ms ease-out, opacity 250ms ease 150ms";
	return (
		<div aria-hidden='true' translate='no' className='pointer-events-none fixed inset-x-0 top-0 z-[100] h-[3px]'>
			<div className='h-full bg-gradient-to-r from-blue-600 to-teal-500 shadow-[0_0_8px_rgba(37,99,235,0.6)]' style={{ width, transition, opacity: phase === "done" ? 0 : 1 }} />
		</div>
	);
}

export default function NavigationProgress() {
	// useSearchParams needs a Suspense boundary
	return (
		<Suspense fallback={null}>
			<ProgressBar />
		</Suspense>
	);
}
