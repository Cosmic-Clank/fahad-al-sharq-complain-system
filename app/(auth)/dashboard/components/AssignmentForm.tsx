"use client";
import React from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { assignComplaintToUser, fetchUsers } from "./actions";
import { PendingButton } from "@/components/ui/pending-button";
import { usePendingAction } from "@/lib/use-pending-action";
import { toast } from "@/lib/notify";
import { useNavRouter } from "@/lib/use-nav-router";
type User = {
	id: number;
	username: string;
	fullName: string;
};

function AssignmentForm({ complaintId }: { complaintId: number }) {
	const assign = usePendingAction();
	const router = useNavRouter();
	const [assignedTo, setAssignedTo] = React.useState<number>();
	const [users, setUsers] = React.useState<User[]>([]);
	React.useEffect(() => {
		const fetchAndSetUsers = async () => {
			const users = await fetchUsers();
			setUsers(users);
		};
		fetchAndSetUsers();
	}, []);
	return (
		<div className='flex'>
			<Select onValueChange={(value) => setAssignedTo(Number(value))}>
				<SelectTrigger className='w-[180px]'>
					<SelectValue placeholder='Assign to' />
				</SelectTrigger>
				<SelectContent>
					{users.map((user) => (
						<SelectItem key={user.id} value={String(user.id)}>
							{user.fullName}
						</SelectItem>
					))}
				</SelectContent>
			</Select>
			<PendingButton
				disabled={!assignedTo}
				pending={assign.pending}
				className='ml-2'
				onClick={() =>
					assign.run(async () => {
						if (!assignedTo) return;
						const result = await assignComplaintToUser(complaintId, assignedTo);
						if (result.success) {
							toast.success(result.message);
							router.refresh();
						} else {
							toast.error(result.message);
						}
					})
				}>
				Assign
			</PendingButton>
		</div>
	);
}

export default AssignmentForm;
