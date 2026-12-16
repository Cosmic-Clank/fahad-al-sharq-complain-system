"use client";

import { translateMessage } from "@/lib/messages-ar";
import { useNavRouter } from "@/lib/use-nav-router";
import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { Loading } from "@/components/ui/loading";
import { DataGrid, type GridColumn } from "@/components/ui/data-grid";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";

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
	const [deleteMessage, setDeleteMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
	const router = useNavRouter();

	// Only rows still in the list count (a deleted employee's id must not stay selected)
	const selectedRows = React.useMemo(() => data.filter((r) => selectedIds.includes(r.id)), [data, selectedIds]);

	const changeSelection = (ids: string[]) => {
		setSelectedIds(ids);
		setDeleteMessage(null); // Clear messages when selection changes
	};

	const handleDeleteConfirm = async () => {
		setIsDeleting(true);
		setDeleteMessage(null);
		try {
			const result = await deleteEmployees(selectedRows.map((row) => row.id)); // revalidatePath in the action refreshes the list
			if (result.success) {
				setDeleteMessage({ type: "success", text: translateMessage(result.message) });
				setSelectedIds([]);
			} else {
				setDeleteMessage({ type: "error", text: translateMessage(result.message) });
			}
		} catch (error) {
			console.error("Client-side error during deletion:", error);
			setDeleteMessage({ type: "error", text: "An unexpected error occurred during deletion." });
		} finally {
			setIsDeleting(false);
		}
	};

	const rowHref = React.useCallback((r: RowData) => `${basePath}/${r.id}`, [basePath]);

	return (
		<div className=''>
			<div className='rounded-md border overflow-hidden'>
				<DataGrid
					columns={COLUMNS}
					data={data}
					getRowId={rowId}
					rowHref={rowHref}
					urlSync
					selectable={canManage} // Row selection only where deletion is allowed
					selectedIds={selectedIds}
					onSelectedIdsChange={changeSelection}
					emptyMessage='No employees yet.'
				/>
			</div>

			{deleteMessage && <div className={`mt-4 p-3 rounded-md text-sm ${deleteMessage.type === "success" ? "bg-green-50 text-green-700 border border-green-200" : "bg-red-50 text-red-700 border border-red-200"}`}>{deleteMessage.text}</div>}

			{canManage && (
				<div className='flex flex-wrap items-center justify-end p-4 gap-3'>
					{selectedRows.length > 0 && (
						<span className='text-sm text-gray-600'>
							<span translate='no'>{selectedRows.length}</span> selected
						</span>
					)}
					<Button className='min-w-[100px] bg-green-500 hover:bg-green-400 hover:cursor-pointer' onClick={() => router.push("/dashboard/admin/employees/create")}>
						Create New
					</Button>
					<AlertDialog>
						<AlertDialogTrigger asChild>
							<Button className='min-w-[100px] bg-red-500 hover:bg-red-400 hover:cursor-pointer' disabled={selectedRows.length === 0 || isDeleting}>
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
								<AlertDialogAction onClick={handleDeleteConfirm} disabled={isDeleting} className='bg-red-600 hover:bg-red-700 text-white'>
									{isDeleting ? (
										<>
											<Loading />
											Deleting...
										</>
									) : (
										"Continue"
									)}
								</AlertDialogAction>
							</AlertDialogFooter>
						</AlertDialogContent>
					</AlertDialog>
				</div>
			)}
		</div>
	);
}

export default CustomDataTable;
