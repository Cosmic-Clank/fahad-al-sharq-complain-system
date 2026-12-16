import prismaClient from "@/lib/prisma";
import { HR_STAFF_ROLES } from "@/lib/hr-roles";
import { formatDubaiLong } from "@/lib/dubai-time";
import { User, CalendarDays, History, Badge as IdBadge } from "lucide-react";
import React, { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import EmployeeEditDialog from "./EmployeeEditDialog";
import ProfileTabs from "./ProfileTabs";
import PageHeader from "@/components/PageHeader";

interface ProfileShellProps {
	children: ReactNode;
	slug: string;
	basePath?: string; // tab links base, e.g. "/dashboard/hr_manager/employees"
	canEditAccount?: boolean; // username/password edit dialog (admin only)
}

/** Shared employee-profile header + tab bar, used by both the admin and HR-manager route trees. */
export default async function ProfileShell({ children, slug, basePath = "/dashboard/admin/employees", canEditAccount = true }: ProfileShellProps) {
	const employeeId = Number(slug);

	const employee = Number.isFinite(employeeId)
		? await prismaClient.user.findUnique({
				where: {
					id: employeeId,
					role: {
						in: HR_STAFF_ROLES,
					},
				},
				select: {
					id: true,
					fullName: true,
					username: true,
					role: true,
					createdAt: true,
					updatedAt: true,
					employeeProfile: { select: { jobTitle: true } },
				},
		  })
		: null;

	if (!employee) {
		return <div className='text-red-500 p-6'>Employee not found.</div>;
	}

	return (
		<div className='p-4 space-y-4'>
			<PageHeader
				icon={User}
				title={<span translate='no'>{employee.fullName}</span>}
				description={
					employee.employeeProfile?.jobTitle ? (
						<span translate='no'>
							<span className='font-medium'>Job title:</span> {employee.employeeProfile.jobTitle}
						</span>
					) : undefined
				}
				meta={
					<div className='flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-gray-700'>
						<div className='flex items-center gap-2 min-w-0'>
							<IdBadge className='w-4 h-4 text-primary shrink-0' />
							<span className='font-medium'>Username:</span> <span className='truncate'>{employee.username}</span>
						</div>
						<Badge variant='outline' className='uppercase text-xs bg-primary/10 text-primary'>
							{employee.role}
						</Badge>
						<div className='flex items-center gap-2'>
							<CalendarDays className='w-4 h-4 text-primary shrink-0' />
							<span className='font-medium'>Joined:</span> {formatDubaiLong(new Date(employee.createdAt))}
						</div>
						<div className='flex items-center gap-2'>
							<History className='w-4 h-4 text-primary shrink-0' />
							<span className='font-medium'>Updated:</span> {formatDubaiLong(new Date(employee.updatedAt))}
						</div>
					</div>
				}
				action={canEditAccount ? <EmployeeEditDialog employee={employee} /> : undefined}
			/>

			{/* Tab bar */}
			<ProfileTabs employeeId={employee.id} basePath={basePath} />

			{/* Active tab content */}
			<div>{children}</div>
		</div>
	);
}
