"use client";
// `useRouter()` whose push/replace also start the top progress bar, so a click that
// navigates in code (table rows, "save and go back" forms, notifications) shows at
// once that it registered. Use it instead of `useRouter` from next/navigation in any
// component that calls router.push / router.replace.
import { useMemo } from "react";
import { useRouter } from "next/navigation";
import { startNavigationProgress } from "./navigation-progress";

export function useNavRouter() {
	const router = useRouter();
	return useMemo(
		() => ({
			back: () => router.back(),
			forward: () => router.forward(),
			refresh: () => router.refresh(),
			prefetch: (href: string, options?: Parameters<typeof router.prefetch>[1]) => router.prefetch(href, options),
			push: (href: string, options?: Parameters<typeof router.push>[1]) => {
				startNavigationProgress(href);
				router.push(href, options);
			},
			replace: (href: string, options?: Parameters<typeof router.replace>[1]) => {
				startNavigationProgress(href);
				router.replace(href, options);
			},
		}),
		[router]
	);
}
