import * as React from "react";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type PendingButtonProps = React.ComponentProps<typeof Button> & {
	/** An action started by this button is running: shows a spinner and disables the button. */
	pending?: boolean;
	/** Text shown while pending (default: the normal label stays, with the spinner in front). */
	pendingText?: React.ReactNode;
};

/**
 * shadcn Button with a pending state (docs/ARCHITECTURE.md, "Save feedback").
 * While `pending` it is disabled, shows a spinner, and hides its own icon so there is only one.
 * Other controls that must not be used meanwhile get `disabled` from the same flag.
 */
function PendingButton({ pending = false, pendingText, children, disabled, className, ...props }: PendingButtonProps) {
	return (
		<Button
			{...props}
			disabled={pending || disabled}
			aria-busy={pending || undefined}
			className={cn("aria-busy:[&>svg:not([data-spinner])]:hidden", className)}>
			{pending && <Loader2 data-spinner className='animate-spin' />}
			{pending && pendingText !== undefined ? pendingText : children}
		</Button>
	);
}

export { PendingButton };
