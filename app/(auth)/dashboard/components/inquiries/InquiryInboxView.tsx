// ADMIN / HR_MANAGER inbox: every inquiry and suggestion, newest first, filtered by status and type (GET form, so the filter lives in the URL).
import React from "react";
import Link from "next/link";
import { Inbox } from "lucide-react";
import prismaClient from "@/lib/prisma";
import type { Prisma } from "@/app/generated/prisma";
import PageHeader from "@/components/PageHeader";
import EmptyState, { EmptyRow } from "@/components/EmptyState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { LinkRow } from "@/components/ui/link-row";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDubaiDateTime } from "@/lib/dubai-time";
import {
	INQUIRY_STATUSES,
	INQUIRY_STATUS_LABELS,
	INQUIRY_STATUS_STYLES,
	INQUIRY_TYPES,
	INQUIRY_TYPE_LABELS,
	INQUIRY_TYPE_STYLES,
	senderRoleLabel,
	type InquiryStatus,
	type InquiryType,
} from "@/lib/inquiries";

/** Newest rows shown; older ones are reached with the filters. */
const LIMIT = 500;

export default async function InquiryInboxView({ base, searchParams }: { base: string; searchParams: { status?: string; type?: string } }) {
	const status = (INQUIRY_STATUSES as readonly string[]).includes(searchParams.status ?? "") ? (searchParams.status as InquiryStatus) : null;
	const type = (INQUIRY_TYPES as readonly string[]).includes(searchParams.type ?? "") ? (searchParams.type as InquiryType) : null;
	const where: Prisma.EmployeeInquiryWhereInput = { ...(status ? { status } : {}), ...(type ? { type } : {}) };

	const [rows, byStatus, total] = await Promise.all([
		prismaClient.employeeInquiry.findMany({
			where,
			orderBy: { createdAt: "desc" },
			take: LIMIT,
			select: { id: true, type: true, subject: true, status: true, createdAt: true, repliedAt: true, user: { select: { fullName: true, role: true } } },
		}),
		prismaClient.employeeInquiry.groupBy({ by: ["status"], where: type ? { type } : {}, _count: { _all: true } }),
		prismaClient.employeeInquiry.count(),
	]);
	const count = (s: InquiryStatus) => byStatus.find((g) => g.status === s)?._count._all ?? 0;
	const filtered = status !== null || type !== null;

	const field = "space-y-1";
	const label = "text-xs font-medium text-gray-600 block";
	const control = "h-9 rounded-md border border-input bg-white px-3 text-sm";

	return (
		<div className='p-4 space-y-4'>
			<PageHeader icon={Inbox} title='Inquiries' description='Questions and suggestions sent by technicians and the inventory manager. Open one to reply and set its status.' />

			{total === 0 ? (
				<EmptyState icon={Inbox}>No inquiries or suggestions yet. They appear here as soon as a technician or the inventory manager sends one.</EmptyState>
			) : (
				<>
					<Card className='p-4'>
						<form method='get' className='flex flex-wrap items-end gap-3'>
							<div className={field}>
								<label htmlFor='inq-status' className={label}>
									Status
								</label>
								<select id='inq-status' name='status' defaultValue={status ?? ""} className={control}>
									<option value=''>All</option>
									{INQUIRY_STATUSES.map((s) => (
										<option key={s} value={s}>
											{INQUIRY_STATUS_LABELS[s]}
										</option>
									))}
								</select>
							</div>
							<div className={field}>
								<label htmlFor='inq-type' className={label}>
									Type
								</label>
								<select id='inq-type' name='type' defaultValue={type ?? ""} className={control}>
									<option value=''>All</option>
									{INQUIRY_TYPES.map((t) => (
										<option key={t} value={t}>
											{INQUIRY_TYPE_LABELS[t]}
										</option>
									))}
								</select>
							</div>
							<Button type='submit' size='sm'>
								Apply
							</Button>
							{filtered && (
								<Link href={base} className='underline text-primary text-sm pb-2'>
									Clear
								</Link>
							)}
						</form>
					</Card>

					<div className='flex flex-wrap items-center gap-2'>
						{INQUIRY_STATUSES.map((s) => (
							<Badge key={s} className={INQUIRY_STATUS_STYLES[s]}>
								{INQUIRY_STATUS_LABELS[s]}:
								<span className='font-bold' translate='no'>
									{count(s)}
								</span>
							</Badge>
						))}
						{type && <span className='text-xs text-gray-500'>Counts are for {INQUIRY_TYPE_LABELS[type].toLowerCase()} messages only.</span>}
					</div>

					<Card className='p-0 overflow-hidden'>
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>Subject</TableHead>
									<TableHead>Type</TableHead>
									<TableHead>From</TableHead>
									<TableHead>Role</TableHead>
									<TableHead>Status</TableHead>
									<TableHead>Sent</TableHead>
									<TableHead>Replied</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{rows.length === 0 ? (
									<EmptyRow colSpan={7}>No messages match your filters.</EmptyRow>
								) : (
									rows.map((q) => (
										<LinkRow key={q.id} href={`${base}/${q.id}`}>
											<TableCell className='font-medium max-w-[22rem] truncate'>
												<Link href={`${base}/${q.id}`} className='hover:underline' title={q.subject}>
													{q.subject}
												</Link>
											</TableCell>
											<TableCell>
												<Badge className={INQUIRY_TYPE_STYLES[q.type]}>{INQUIRY_TYPE_LABELS[q.type]}</Badge>
											</TableCell>
											<TableCell>{q.user.fullName}</TableCell>
											<TableCell className='text-gray-600'>{senderRoleLabel(q.user.role)}</TableCell>
											<TableCell>
												<Badge className={INQUIRY_STATUS_STYLES[q.status]}>{INQUIRY_STATUS_LABELS[q.status]}</Badge>
											</TableCell>
											<TableCell>{formatDubaiDateTime(q.createdAt)}</TableCell>
											<TableCell>{q.repliedAt ? formatDubaiDateTime(q.repliedAt) : <span className='text-gray-400'>-</span>}</TableCell>
										</LinkRow>
									))
								)}
							</TableBody>
						</Table>
					</Card>
					{rows.length === LIMIT && <p className='text-xs text-gray-500'>Showing the newest {LIMIT} messages. Use the filters to find older ones.</p>}
				</>
			)}
		</div>
	);
}
