// Client-side signal that a page navigation has started, for the top progress bar
// (`components/NavigationProgress.tsx`). Next.js has no "navigation started" event:
// link clicks are caught by the bar itself, and code that navigates with the router
// goes through `useNavRouter()` (`lib/use-nav-router.ts`), which calls `startNavigationProgress`.

type Listener = () => void;

const listeners = new Set<Listener>();

/** True when `href` points to another page of this site (not the page we are on, not another site). */
export function isOtherPageOfThisSite(href: string): boolean {
	if (typeof window === "undefined") return false;
	let url: URL;
	try {
		url = new URL(href, window.location.href);
	} catch {
		return false;
	}
	if (url.origin !== window.location.origin) return false;
	return url.pathname !== window.location.pathname || url.search !== window.location.search;
}

/** Shows the progress bar if `href` (when given) leads to another page of this site. */
export function startNavigationProgress(href?: string): void {
	if (typeof window === "undefined") return;
	if (href !== undefined && !isOtherPageOfThisSite(href)) return;
	listeners.forEach((listener) => listener());
}

/** Subscribe to navigation starts; returns the unsubscribe function. */
export function onNavigationStart(listener: Listener): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}
