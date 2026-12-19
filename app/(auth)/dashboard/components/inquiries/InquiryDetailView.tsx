// ADMIN / HR_MANAGER: one inquiry or suggestion with the reply form.
import React from "react";
import Link from "next/link";
import { ArrowLeft, MessageSquare } from "lucide-react";
import prismaClient from "@/lib/prisma";
import PageHeader from "@/components/PageHeader";
import EmptyState from "@/components/EmptyState";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { formatDubaiDateTime } from "@/lib/dubai-time";
import { INQUIRY_STATUS_LABELS, INQUIRY_STATUS_STYLES, INQUIRY_TYPE_LABELS, INQUIRY_TYPE_STYLES, senderRoleLabel } from "@/lib/inquiries";
import InquiryReplyForm from "./InquiryReplyForm";

export default async function InquiryDetailView({ base, id }: { base: string; id: string }) {
	const numericId = Number(id);
	const inquiry =
		Number.isInteger(numericId) && numericId > 0
			? await prismaClient.employeeInquiry.findUnique({ where: { id: numericId }, include: { user: { select: { fullName: true, role: true } } } })
			: null;

	const back = (
		<Link href={base} className='inline-flex items-center gap-1 text-sm underline text-primary'>
			<ArrowLeft className='h-3.5 w-3.5' />
			Back to Inquiries
		</Link>
	);

	if (!inquiry) {
		return (
			<div className='p-4 space-y-4'>
				<PageHeader icon={MessageSquare} title='Inquiry' meta={back} />
				<EmptyState>This message no longer exists. The sender may have deleted it.</EmptyState>
			</div>
		);
	}

	return (
		<div className='p-4 space-y-4'>
			<PageHeader
				icon={MessageSquare}
				title={<span className='break-words'>{inquiry.subject}</span>}
				description={`${INQUIRY_TYPE_LABELS[inquiry.type]} from ${inquiry.user.fullName} (${senderRoleLabel(inquiry.user.role)}), sent ${formatDubaiDateTime(inquiry.createdAt)}`}
				meta={
					<div className='flex flex-wrap items-center gap-2'>
						<Badge className={INQUIRY_TYPE_STYLES[inquiry.type]}>{INQUIRY_TYPE_LABELS[inquiry.type]}</Badge>
						<Badge className={INQUIRY_STATUS_STYLES[inquiry.status]}>{INQUIRY_STATUS_LABELS[inquiry.status]}</Badge>
						{back}
					</div>
				}
			/>

			<Card className='p-6 space-y-2'>
				<h2 className='text-lg font-semibold'>Message</h2>
				<p className='text-sm text-gray-800 whitespace-pre-wrap break-words'>{inquiry.message}</p>
			</Card>

			<Card className='p-6 space-y-3'>
				<div>
					<h2 className='text-lg font-semibold'>Reply</h2>
					<p className='text-xs text-gray-500'>
						{inquiry.reply
							? `Last saved by ${inquiry.repliedByName ?? "a deleted user"}${inquiry.repliedAt ? ` on ${formatDubaiDateTime(inquiry.repliedAt)}` : ""}. Editing it notifies the sender again.`
							: "One reply per message. The sender is notified when you save it or change the status."}
					</p>
				</div>
				<div className='max-w-2xl'>
					<InquiryReplyForm
						key={inquiry.updatedAt.toISOString()}
						id={inquiry.id}
						updatedAt={inquiry.updatedAt.toISOString()}
						reply={inquiry.reply ?? ""}
						status={inquiry.status}
						hasReply={!!inquiry.reply}
					/>
				</div>
			</Card>
		</div>
	);
}
