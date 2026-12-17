"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { PendingButton } from "@/components/ui/pending-button";
import { askConfirm, toast } from "@/lib/notify";
import { cancelMyLeave } from "../actions";

export default function CancelLeaveButton({ leaveId }: { leaveId: number }) {
	const router = useRouter();
	const [isBusy, setIsBusy] = useState(false);

	const handleCancel = async () => {
		if (!askConfirm("Cancel this leave request?")) return;
		setIsBusy(true);
		try {
			const result = await cancelMyLeave(leaveId);
			if (result.success) {
				toast.success(result.message);
				router.refresh();
			} else {
				toast.error(result.message);
			}
		} catch (error) {
			console.error("Action failed:", error);
			toast.error("Something went wrong. Please try again.");
		} finally {
			setIsBusy(false);
		}
	};

	return (
		<PendingButton type='button' variant='outline' size='sm' className='text-red-600' onClick={handleCancel} pending={isBusy}>
			Cancel request
		</PendingButton>
	);
}
