"use client";
// The sender's "New" form: Inquiry or Suggestion, a short subject and the message. Always sent under the sender's name.

import React, { useState } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { MessageSquarePlus, Send } from "lucide-react";
import PageHeader from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { PendingButton } from "@/components/ui/pending-button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/lib/notify";
import { useNavRouter } from "@/lib/use-nav-router";
import { INQUIRY_SUBJECT_MAX, INQUIRY_TEXT_MAX, INQUIRY_TYPES, INQUIRY_TYPE_LABELS, newInquirySchema, type NewInquiryInput } from "@/lib/inquiries";
import { createInquiry } from "./actions";

const TYPE_HINTS = {
	INQUIRY: "A question for the office (salary, leave, documents, rules...).",
	SUGGESTION: "An idea to improve the work, the tools or the company.",
} as const;

export default function NewInquiryForm({ base }: { base: string }) {
	const router = useNavRouter();
	const [pending, setPending] = useState(false);

	const form = useForm<NewInquiryInput>({
		resolver: zodResolver(newInquirySchema),
		defaultValues: { type: "INQUIRY", subject: "", message: "" },
	});
	const type = form.watch("type");
	const subjectLength = form.watch("subject").length;
	const messageLength = form.watch("message").length;

	const onSubmit = async (values: NewInquiryInput) => {
		if (pending) return;
		setPending(true);
		let leaving = false;
		try {
			const result = await createInquiry(values);
			if (result.success) {
				leaving = true; // stay pending until the list opens, so it cannot be sent twice
				toast.success(result.message);
				router.push(result.id ? `${base}#inquiry-${result.id}` : base);
			} else {
				toast.error(result.message);
			}
		} catch (error) {
			console.error("Action failed:", error);
			toast.error("Something went wrong. Please try again.");
		} finally {
			if (!leaving) setPending(false);
		}
	};

	const card = "p-6 bg-white rounded-sm border-l-4 focus-within:border-primary";

	return (
		<Form {...form}>
			<form onSubmit={form.handleSubmit(onSubmit)} className='max-w-2xl mx-auto space-y-3 p-4'>
				<PageHeader icon={MessageSquarePlus} title='New Inquiry or Suggestion' description='The admin and HR will see it with your name and reply on your My Inquiries page.' />

				<FormField
					control={form.control}
					name='type'
					render={({ field }) => (
						<FormItem className={card}>
							<FormLabel>Type</FormLabel>
							<Select onValueChange={field.onChange} value={field.value} disabled={pending}>
								<FormControl>
									<SelectTrigger className='w-full sm:w-64'>
										<SelectValue placeholder='Choose a type' />
									</SelectTrigger>
								</FormControl>
								<SelectContent>
									{INQUIRY_TYPES.map((t) => (
										<SelectItem key={t} value={t}>
											{INQUIRY_TYPE_LABELS[t]}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
							<FormDescription>{TYPE_HINTS[type] ?? ""}</FormDescription>
							<FormMessage />
						</FormItem>
					)}
				/>

				<FormField
					control={form.control}
					name='subject'
					render={({ field }) => (
						<FormItem className={card}>
							<FormLabel>Subject</FormLabel>
							<FormControl>
								<Input placeholder='e.g. Question about my leave balance' maxLength={INQUIRY_SUBJECT_MAX} {...field} disabled={pending} />
							</FormControl>
							<FormDescription translate='no'>
								{subjectLength}/{INQUIRY_SUBJECT_MAX}
							</FormDescription>
							<FormMessage />
						</FormItem>
					)}
				/>

				<FormField
					control={form.control}
					name='message'
					render={({ field }) => (
						<FormItem className={card}>
							<FormLabel>Message</FormLabel>
							<FormControl>
								<Textarea rows={8} className='min-h-40' placeholder='Write your message here.' maxLength={INQUIRY_TEXT_MAX} {...field} disabled={pending} />
							</FormControl>
							<FormDescription translate='no'>
								{messageLength}/{INQUIRY_TEXT_MAX}
							</FormDescription>
							<FormMessage />
						</FormItem>
					)}
				/>

				<div className='flex flex-wrap justify-end gap-2'>
					<Button type='button' variant='outline' asChild disabled={pending}>
						<Link href={base}>Cancel</Link>
					</Button>
					<PendingButton type='submit' className='gap-2' pending={pending} pendingText='Sending...'>
						<Send className='h-4 w-4' />
						Send
					</PendingButton>
				</div>
			</form>
		</Form>
	);
}
