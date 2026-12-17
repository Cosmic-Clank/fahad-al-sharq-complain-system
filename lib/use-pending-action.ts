"use client";
// Click feedback for server actions (docs/ARCHITECTURE.md, "Save feedback", tier A).
// `run(task)` marks the action pending from the click until `task` settles, and ignores
// a second click that arrives while it runs: the ref lock closes the gap between the click
// and the re-render that disables the button (two clicks in one frame both get through a
// `disabled={pending}` check alone). A thrown error shows the translated "Something went
// wrong" toast and resolves to undefined, so a caller only handles the results it expects.
import { useCallback, useRef, useState } from "react";
import { toast } from "@/lib/notify";

export interface PendingAction {
	/** true from the click until the task settles; use it to disable every control that must not be used meanwhile */
	pending: boolean;
	/** true only for the task started with this key (several buttons share one hook: spinner on the clicked one) */
	is: (key: string | number) => boolean;
	/** Runs `task` unless another one is running. Resolves to the task's result, or undefined when skipped or thrown. */
	run: <T>(task: () => Promise<T>, key?: string | number) => Promise<T | undefined>;
}

export function usePendingAction(): PendingAction {
	const [active, setActive] = useState<{ key: string | number | null } | null>(null);
	const locked = useRef(false);

	const run = useCallback(async <T,>(task: () => Promise<T>, key: string | number | null = null): Promise<T | undefined> => {
		if (locked.current) return undefined;
		locked.current = true;
		setActive({ key });
		try {
			return await task();
		} catch (error) {
			console.error("Action failed:", error);
			toast.error("Something went wrong. Please try again.");
			return undefined;
		} finally {
			locked.current = false;
			setActive(null);
		}
	}, []);

	const is = useCallback((key: string | number) => active !== null && active.key === key, [active]);

	return { pending: active !== null, is, run };
}
