"use client";

import * as React from "react";

import { AlertDialog, AlertDialogAction } from "@/components/ui/alert-dialog";
import { PendingButton } from "@/components/ui/pending-button";
import { usePendingAction } from "@/lib/use-pending-action";

/**
 * A confirm dialog whose action keeps it open until the server has answered (docs/ARCHITECTURE.md, "Save feedback", tier A).
 * Use `AsyncAlertDialog` in place of `AlertDialog` and `AsyncAlertDialogAction` in place of `AlertDialogAction`;
 * everything else (trigger, content, cancel) stays as it was. While the action runs, the confirm button shows a
 * spinner and is disabled, and Esc / the overlay / Cancel cannot close the dialog. When it settles the dialog closes,
 * unless the handler returned `false` (a failed save that should leave the dialog as it was).
 */
const PendingContext = React.createContext<{ run: (task: () => Promise<unknown>) => Promise<void>; pending: boolean } | null>(null);

function AsyncAlertDialog({ children, open: openProp, onOpenChange, ...props }: React.ComponentProps<typeof AlertDialog>) {
	const [openState, setOpenState] = React.useState(false);
	const open = openProp ?? openState;
	const action = usePendingAction();

	const setOpen = React.useCallback(
		(next: boolean) => {
			if (!next && action.pending) return; // not while the server is working
			if (openProp === undefined) setOpenState(next);
			onOpenChange?.(next);
		},
		[action.pending, onOpenChange, openProp]
	);

	const run = React.useCallback(
		async (task: () => Promise<unknown>) => {
			const result = await action.run(async () => (await task()) !== false);
			if (result) setOpen(false);
		},
		[action, setOpen]
	);

	return (
		<PendingContext.Provider value={{ run, pending: action.pending }}>
			<AlertDialog {...props} open={open} onOpenChange={setOpen}>
				{children}
			</AlertDialog>
		</PendingContext.Provider>
	);
}

function AsyncAlertDialogAction({ onClick, className, children, disabled, ...props }: Omit<React.ComponentProps<typeof PendingButton>, "pending" | "onClick"> & { onClick: () => unknown }) {
	const ctx = React.useContext(PendingContext);
	if (!ctx) throw new Error("AsyncAlertDialogAction must be used inside AsyncAlertDialog");
	return (
		<AlertDialogAction asChild>
			<PendingButton
				{...props}
				className={className}
				pending={ctx.pending}
				disabled={disabled}
				onClick={(e) => {
					e.preventDefault(); // Radix would close the dialog at once
					void ctx.run(async () => onClick());
				}}>
				{children}
			</PendingButton>
		</AlertDialogAction>
	);
}

export { AsyncAlertDialog, AsyncAlertDialogAction };
