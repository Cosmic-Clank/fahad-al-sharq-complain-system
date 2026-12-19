"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { AsyncAlertDialog, AsyncAlertDialogAction } from "@/components/ui/async-alert-dialog";
import { toast } from "@/lib/notify";
import { deleteMyInquiry } from "./actions";

/** The sender deletes their own message (only offered while it is Open with no reply; the server checks again). */
export default function DeleteInquiryButton({ id, subject }: { id: number; subject: string }) {
	const router = useRouter();

	const confirm = async () => {
		const result = await deleteMyInquiry(id);
		if (!result.success) {
			toast.error(result.message);
			return false;
		}
		toast.success(result.message);
		router.refresh();
	};

	return (
		<AsyncAlertDialog>
			<AlertDialogTrigger asChild>
				<Button variant='outline' size='sm' className='gap-2 text-red-600'>
					<Trash2 className='h-3.5 w-3.5' />
					Delete
				</Button>
			</AlertDialogTrigger>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>Delete this message?</AlertDialogTitle>
					<AlertDialogDescription>
						<span className='font-semibold'>{subject}</span> will be removed for you and for the admin and HR. This cannot be undone.
					</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogFooter className='gap-2'>
					<AlertDialogCancel>Cancel</AlertDialogCancel>
					<AsyncAlertDialogAction className='bg-red-600 hover:bg-red-700' onClick={confirm}>
						Delete
					</AsyncAlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AsyncAlertDialog>
	);
}
