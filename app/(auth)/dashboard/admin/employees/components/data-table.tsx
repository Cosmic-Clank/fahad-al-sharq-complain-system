"use client";

import { useNavRouter } from "@/lib/use-nav-router";
import React, { useState } from "react";
import { Plus, Trash2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Loading } from "@/components/ui/loading";
import { DataGrid, type GridColumn } from "@/components/ui/data-grid";
import { AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { AsyncAlertDialog, AsyncAlertDialogAction } from "@/components/ui/async-alert-dialog";
import PageHeader from "@/components/PageHeader";
import { toast } from "@/lib/notify";

import { deleteEmployees } from "../actions";

type RowData = {
	id: string;
	fullName: string;
	username: string;
	/** Dubai date for display */
	createdAt: string;
	/** For sorting */
	createdAtISO: string;
};

const COLUMNS: GridColumn<RowData>[] = [
	{ id: "id", header: "ID", value: (r) => Number(r.id), className: "w-20" },
	{ id: "fullName", header: "Full Name", value: (r) => r.fullName },
	{ id: "username", header: "Username", value: (r) => r.username },
	{ id: "createdAt", header: "Created At", value: (r) => r.createdAtISO, cell: (r) => r.createdAt },
];

const rowId = (r: RowData) => r.id;

interface CustomDataTableProps {
	data: RowData[];
	basePath?: string; // where row clicks navigate
	canManage?: boolean; // create/delete buttons (admin only)
}

function CustomDataTable({ data, basePath = "/dashboard/admin/employees", canManage = true }: CustomDataTableProps) {
	const [selectedIds, setSelectedIds] = useState<string[]>([]);
	const [isDeleting, setIsDeleting] = useState(false);
	const router = useNavRouter();

	// Only rows still in the list count (a deleted employee's id must not stay selected)
	const selectedRows = React.useMemo(() => data.filter((r) => selectedIds.includes(r.id)), [data, selectedIds]);

	const handleDeleteConfirm = async () => {
		setIsDeleting(true);
		try {
			const result = await deleteEmployees(selectedRows.map((row) => row.id)); // revalidatePath in the action refreshes the list
			if (result.success) {
				toast.success(result.message);
				setSelectedIds([]);
			} else {
				toast.error(result.message);
			}
		} catch (error) {
			console.error("Client-side error during deletion:", error);
			toast.error("Failed to delete employees. An unexpected error occurred.");
		} finally {
			setIsDeleting(false);
		}
	};

	const rowHref = React.useCallback((r: RowData) => `${basePath}/${r.id}`, [basePath]);

	return (
		<div className='p-4 space-y-4'>
			<PageHeader
				icon={Users}
				title='Employees'
				description="Staff accounts. Click a row to open the employee's profile."
				action={
					canManage && (
						<div className='flex flex-wrap items-center gap-2'>
							{selectedRows.length > 0 && (
								<span className='text-sm text-gray-600'>
									<span translate='no'>{selectedRows.length}</span> selected
								</span>
							)}
							<AsyncAlertDialog>
								<AlertDialogTrigger asChild>
									<Button variant='outline' className='gap-2 text-red-600 hover:text-red-700' disabled={selectedRows.length === 0 || isDeleting}>
										<Trash2 className='h-4 w-4' />
										{isDeleting ? "Deleting..." : "Delete Selected"}
									</Button>
								</AlertDialogTrigger>
								<AlertDialogContent>
									<AlertDialogHeader>
										<AlertDialogTitle>Are you absolutely sure?</AlertDialogTitle>
										<AlertDialogDescription>This action cannot be undone. This will permanently delete the selected employee(s) data.</AlertDialogDescription>
									</AlertDialogHeader>
									<AlertDialogFooter>
										<AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
										<AsyncAlertDialogAction onClick={handleDeleteConfirm} disabled={isDeleting} className='bg-red-600 hover:bg-red-700 text-white'>
											{isDeleting ? (
												<>
													<Loading />
													Deleting...
												</>
											) : (
												"Continue"
											)}
										</AsyncAlertDialogAction>
									</AlertDialogFooter>
								</AlertDialogContent>
							</AsyncAlertDialog>
							<Button className='gap-2' onClick={() => router.push("/dashboard/admin/employees/create")}>
								<Plus className='h-4 w-4' />
								Create New
							</Button>
						</div>
					)
				}
			/>

			<Card className='p-0 overflow-hidden'>
				<DataGrid
					columns={COLUMNS}
					data={data}
					getRowId={rowId}
					rowHref={rowHref}
					urlSync
					selectable={canManage} // Row selection only where deletion is allowed
					selectedIds={selectedIds}
					onSelectedIdsChange={setSelectedIds}
					emptyMessage='No employees yet.'
				/>
			</Card>
		</div>
	);
}

export default CustomDataTable;
