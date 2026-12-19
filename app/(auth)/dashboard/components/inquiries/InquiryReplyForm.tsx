"use client";
// ADMIN / HR_MANAGER: write or edit the one reply and set Open / Answered / Closed.

import React, { useTransition } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Save } from "lucide-react";
import { PendingButton } from "@/components/ui/pending-button";
import { Textarea } from "@/components/ui/textarea";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/lib/notify";
import { usePendingAction } from "@/lib/use-pending-action";
import { INQUIRY_STATUSES, INQUIRY_STATUS_LABELS, INQUIRY_TEXT_MAX, inquiryReplySchema, type InquiryReplyInput, type InquiryStatus } from "@/lib/inquiries";
import { saveInquiryReply } from "./actions";

export default function InquiryReplyForm({ id, updatedAt, reply, status, hasReply }: { id: number; updatedAt: string; reply: string; status: InquiryStatus; hasReply: boolean }) {
	const router = useRouter();
	const action = usePendingAction();
	const [refreshing, startTransition] = useTransition();
	const busy = action.pending || refreshing;

	const form = useForm<InquiryReplyInput>({
		resolver: zodResolver(inquiryReplySchema),
		defaultValues: { reply, status },
	});
	const replyLength = form.watch("reply").length;

	const onSubmit = (values: InquiryReplyInput) =>
		action.run(async () => {
			const result = await saveInquiryReply(id, values, updatedAt);
			if (!result.success) {
				toast.error(result.message);
				return;
			}
			toast.success(result.message);
			if (result.changed) startTransition(() => router.refresh());
		});

	return (
		<Form {...form}>
			<form onSubmit={form.handleSubmit(onSubmit)} className='space-y-4'>
				<FormField
					control={form.control}
					name='reply'
					render={({ field }) => (
						<FormItem>
							<FormLabel>Reply to the sender</FormLabel>
							<FormControl>
								<Textarea
									rows={6}
									className='min-h-32'
									maxLength={INQUIRY_TEXT_MAX}
									placeholder='Write your reply.'
									{...field}
									onChange={(e) => {
										field.onChange(e);
										// First reply on an open message: suggest Answered unless the status was already changed by hand
										if (!hasReply && e.target.value.trim() && !form.getFieldState("status").isDirty && form.getValues("status") === "OPEN") {
											form.setValue("status", "ANSWERED");
										}
									}}
									disabled={busy}
								/>
							</FormControl>
							<FormDescription translate='no'>
								{replyLength}/{INQUIRY_TEXT_MAX}
							</FormDescription>
							<FormMessage />
						</FormItem>
					)}
				/>
				<FormField
					control={form.control}
					name='status'
					render={({ field }) => (
						<FormItem>
							<FormLabel>Status</FormLabel>
							<Select onValueChange={(v) => form.setValue("status", v as InquiryStatus, { shouldDirty: true })} value={field.value} disabled={busy}>
								<FormControl>
									<SelectTrigger className='w-full sm:w-56'>
										<SelectValue />
									</SelectTrigger>
								</FormControl>
								<SelectContent>
									{INQUIRY_STATUSES.map((s) => (
										<SelectItem key={s} value={s}>
											{INQUIRY_STATUS_LABELS[s]}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
							<FormMessage />
						</FormItem>
					)}
				/>
				<PendingButton type='submit' className='gap-2' pending={busy}>
					<Save className='h-4 w-4' />
					Save
				</PendingButton>
			</form>
		</Form>
	);
}
