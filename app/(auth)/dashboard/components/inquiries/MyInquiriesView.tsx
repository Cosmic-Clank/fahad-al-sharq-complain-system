// The sender's own inquiries and suggestions (technician, inventory manager), newest first, with the reply under each.
import React from "react";
import Link from "next/link";
import { MessageSquare, Plus } from "lucide-react";
import prismaClient from "@/lib/prisma";
import { requireRole } from "@/lib/authz";
import PageHeader from "@/components/PageHeader";
import EmptyState from "@/components/EmptyState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatDubaiDateTime } from "@/lib/dubai-time";
import { INQUIRY_SENDER_ROLES, INQUIRY_STATUS_LABELS, INQUIRY_STATUS_STYLES, INQUIRY_TYPE_LABELS, INQUIRY_TYPE_STYLES } from "@/lib/inquiries";
import DeleteInquiryButton from "./DeleteInquiryButton";

export default async function MyInquiriesView({ base }: { base: string }) {
	const actor = await requireRole([...INQUIRY_SENDER_ROLES]);
	if (!actor) return null; // the page's withRole already refused

	const inquiries = await prismaClient.employeeInquiry.findMany({
		where: { userId: actor.id },
		orderBy: { createdAt: "desc" },
		select: { id: true, type: true, subject: true, message: true, status: true, reply: true, repliedByName: true, repliedAt: true, createdAt: true },
	});

	const newButton = (
		<Button asChild className='gap-2'>
			<Link href={`${base}/new`}>
				<Plus className='h-4 w-4' />
				New
			</Link>
		</Button>
	);

	return (
		<div className='p-4 space-y-4'>
			<PageHeader icon={MessageSquare} title='My Inquiries' description='Send the office a question or a suggestion. The admin and HR read every message and reply here.' action={newButton} />

			{inquiries.length === 0 ? (
				<EmptyState icon={MessageSquare} action={newButton}>
					You have not sent anything yet. Click &ldquo;New&rdquo; to send an inquiry or a suggestion.
				</EmptyState>
			) : (
				<div className='space-y-3'>
					{inquiries.map((q) => (
						<Card key={q.id} id={`inquiry-${q.id}`} className='p-4 space-y-2 scroll-mt-20 target:ring-2 target:ring-primary'>
							<div className='flex flex-wrap items-center gap-2'>
								<Badge className={INQUIRY_TYPE_STYLES[q.type]}>{INQUIRY_TYPE_LABELS[q.type]}</Badge>
								<Badge className={INQUIRY_STATUS_STYLES[q.status]}>{INQUIRY_STATUS_LABELS[q.status]}</Badge>
								<span className='text-xs text-gray-500'>{formatDubaiDateTime(q.createdAt)}</span>
								{q.status === "OPEN" && !q.reply && (
									<div className='ml-auto'>
										<DeleteInquiryButton id={q.id} subject={q.subject} />
									</div>
								)}
							</div>
							<h3 className='font-semibold break-words'>{q.subject}</h3>
							<p className='text-sm text-gray-700 whitespace-pre-wrap break-words'>{q.message}</p>
							{q.reply ? (
								<div className='rounded-md border border-green-200 bg-green-50 p-3 text-sm space-y-1'>
									<p className='text-xs text-green-800 font-medium'>
										Reply{q.repliedByName ? ` from ${q.repliedByName}` : ""}
										{q.repliedAt ? `, ${formatDubaiDateTime(q.repliedAt)}` : ""}
									</p>
									<p className='text-gray-800 whitespace-pre-wrap break-words'>{q.reply}</p>
								</div>
							) : (
								<p className='text-xs text-gray-500'>{q.status === "CLOSED" ? "Closed without a reply." : "No reply yet."}</p>
							)}
						</Card>
					))}
				</div>
			)}
		</div>
	);
}
