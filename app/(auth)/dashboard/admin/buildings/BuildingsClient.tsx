"use client";

import * as React from "react";
import { Building2, Pencil, Plus, Power, PowerOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { createBuilding, renameBuilding, setBuildingActive } from "./actions";
import { toast } from "@/lib/notify";
import { Badge } from "@/components/ui/badge";

import { Button } from "@/components/ui/button";
import { PendingButton } from "@/components/ui/pending-button";
import { AsyncAlertDialog, AsyncAlertDialogAction } from "@/components/ui/async-alert-dialog";
import { usePendingAction } from "@/lib/use-pending-action";
import { Card } from "@/components/ui/card";
import EmptyState from "@/components/EmptyState";
import PageHeader from "@/components/PageHeader";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/** unlinkedRecords = older complaints / inventory requests stored only with this name, not linked to the building yet */
type Building = { id: string; buildingName: string; emirate: string; isActive: boolean; unlinkedRecords: number; legacyRequests: number };

// Emirates list
const EMIRATE_OPTIONS = ["Ajman", "Sharjah", "Dubai"];

export default function BuildingsClient({ buildings }: { buildings: Building[] }) {
	const router = useRouter();
	const [openAdd, setOpenAdd] = React.useState(false);
	const [name, setName] = React.useState("");
	const [emirate, setEmirate] = React.useState("");

	const canSave = Boolean(name.trim()) && Boolean(emirate.trim());
	const add = usePendingAction();

	const confirmAdd = () =>
		add.run(async () => {
			const formData = new FormData();
			formData.set("buildingName", name);
			formData.set("emirate", emirate);
			const result = await createBuilding(formData);
			if (!result.success) {
				toast.error(result.message);
				return;
			}
			toast.success(result.message);
			setName("");
			setEmirate("");
			setOpenAdd(false);
			router.refresh();
		});

	return (
		<div className='p-4 space-y-4'>
			<PageHeader
				icon={Building2}
				title='Buildings'
				description='The buildings on the complaint forms and the inventory request form. Deactivate a building to hide it from new forms; its history is kept.'
				action={
					/* Add building */
					<Dialog open={openAdd} onOpenChange={setOpenAdd}>
						<DialogTrigger asChild>
							<Button className='gap-2'>
								<Plus className='h-4 w-4' />
								Add Building
							</Button>
						</DialogTrigger>
						<DialogContent className='sm:max-w-md'>
							<DialogHeader>
								<DialogTitle>Add a new building</DialogTitle>
								<DialogDescription>Both fields are required.</DialogDescription>
							</DialogHeader>

							<div className='grid gap-4'>
								{/* Building name */}
								<div className='grid gap-2'>
									<Label htmlFor='buildingName'>Building Name</Label>
									<Input id='buildingName' placeholder='e.g., Al Barsha 1' value={name} onChange={(e) => setName(e.target.value)} />
								</div>

								{/* Emirate selection */}
								<div className='grid gap-2'>
									<Label>Emirate</Label>
									<Select value={emirate} onValueChange={setEmirate}>
										<SelectTrigger>
											<SelectValue placeholder='Select an emirate' />
										</SelectTrigger>
										<SelectContent className='max-h-80'>
											{EMIRATE_OPTIONS.map((opt) => (
												<SelectItem key={opt} value={opt}>
													{opt}
												</SelectItem>
											))}
										</SelectContent>
									</Select>
								</div>

								<div className='flex justify-end'>
									<AlertDialog>
										<AlertDialogTrigger asChild>
											<Button type='button' disabled={!canSave || add.pending}>
												Save
											</Button>
										</AlertDialogTrigger>
										<AlertDialogContent>
											<AlertDialogHeader>
												<AlertDialogTitle>Confirm addition</AlertDialogTitle>
												<AlertDialogDescription>
													Add <span className='font-semibold'>{name || "this building"}</span> in <span className='font-semibold'>{emirate || "selected emirate"}</span>?
												</AlertDialogDescription>
											</AlertDialogHeader>
											<AlertDialogFooter>
												<AlertDialogCancel disabled={add.pending}>Cancel</AlertDialogCancel>

												{/* The dialog stays open (preventDefault) with a spinner until the server answers; on failure the form is left as it was */}
												<AlertDialogAction asChild>
													<PendingButton
														type='button'
														pending={add.pending}
														onClick={(e) => {
															e.preventDefault();
															void confirmAdd();
														}}>
														Confirm
													</PendingButton>
												</AlertDialogAction>
											</AlertDialogFooter>
										</AlertDialogContent>
									</AlertDialog>
								</div>
							</div>

							<DialogFooter />
						</DialogContent>
					</Dialog>
				}
			/>

			{buildings.length === 0 ? (
				<EmptyState>No buildings yet. Click &ldquo;Add Building&rdquo;.</EmptyState>
			) : (
				<Card className='p-0 overflow-hidden'>
					<div className='overflow-x-auto'>
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead className='w-12 text-center'>#</TableHead>
									<TableHead>Building Name</TableHead>
									<TableHead>Emirate</TableHead>
									<TableHead>Status</TableHead>
									<TableHead className='w-px text-right'>Actions</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{buildings.map((b, idx) => (
									<TableRow key={b.id} className={b.isActive ? undefined : "text-muted-foreground"}>
										<TableCell className='text-center align-middle'>{idx + 1}</TableCell>
										<TableCell className='font-medium whitespace-normal break-words'>{b.buildingName}</TableCell>
										<TableCell>{b.emirate || "-"}</TableCell>
										<TableCell>
											{b.isActive ? (
												<Badge className='bg-green-100 text-green-800 hover:bg-green-100'>Active</Badge>
											) : (
												<Badge variant='secondary'>Inactive</Badge>
											)}
										</TableCell>
										<TableCell className='text-right'>
											<div className='flex justify-end gap-2'>
												<EditNameButton building={b} />
												<ActiveToggleButton building={b} />
											</div>
										</TableCell>
									</TableRow>
								))}
							</TableBody>
						</Table>
					</div>
				</Card>
			)}
		</div>
	);
}

function ActiveToggleButton({ building }: { building: Building }) {
	const router = useRouter();
	const deactivating = building.isActive;

	// AsyncAlertDialog keeps the dialog open, with a spinner on the button, until this has finished
	const confirm = async () => {
		const result = await setBuildingActive(Number(building.id), !deactivating);
		if (result.success) {
			toast.success(result.message);
			router.refresh();
		} else {
			toast.error(result.message);
		}
	};

	return (
		<AsyncAlertDialog>
			<AlertDialogTrigger asChild>
				<Button variant={deactivating ? "outline" : "default"} size='sm' className='gap-2'>
					{deactivating ? <PowerOff className='h-4 w-4' /> : <Power className='h-4 w-4' />}
					{deactivating ? "Deactivate" : "Reactivate"}
				</Button>
			</AlertDialogTrigger>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>{deactivating ? "Deactivate building" : "Reactivate building"}</AlertDialogTitle>
					<AlertDialogDescription>
						{deactivating ? (
							<>
								<span className='font-semibold'>{building.buildingName}</span> will no longer appear on the complaint forms or the inventory request form. Its past complaints, requests and reports are kept, and you can reactivate it any time.
							</>
						) : (
							<>
								<span className='font-semibold'>{building.buildingName}</span> will appear on the complaint forms and the inventory request form again.
							</>
						)}
					</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogFooter className='gap-2'>
					<AlertDialogCancel>Cancel</AlertDialogCancel>
					<AsyncAlertDialogAction onClick={confirm}>{deactivating ? "Deactivate" : "Reactivate"}</AsyncAlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AsyncAlertDialog>
	);
}

function EditNameButton({ building }: { building: Building }) {
	const router = useRouter();
	const [open, setOpen] = React.useState(false);
	const [name, setName] = React.useState(building.buildingName);
	const rename = usePendingAction();

	const save = () =>
		rename.run(async () => {
			const result = await renameBuilding({ id: Number(building.id), buildingName: name });
			if (result.success) {
				toast.success(result.message);
				setOpen(false);
				router.refresh();
			} else {
				toast.error(result.message);
			}
		});

	return (
		<Dialog
			open={open}
			onOpenChange={(o) => {
				setOpen(o);
				if (o) setName(building.buildingName);
			}}>
			<DialogTrigger asChild>
				<Button variant='outline' size='sm' className='gap-2'>
					<Pencil className='h-4 w-4' />
					Edit
				</Button>
			</DialogTrigger>
			<DialogContent className='sm:max-w-md'>
				<DialogHeader>
					<DialogTitle>Edit building name</DialogTitle>
					<DialogDescription>Complaints and inventory requests of this building show its current name, so they will show the new name.</DialogDescription>
				</DialogHeader>
				{building.unlinkedRecords > 0 && (
					<p className='text-sm rounded-md border border-amber-300 bg-amber-50 text-amber-900 p-2'>
						{building.unlinkedRecords} older record{building.unlinkedRecords === 1 ? " is" : "s are"} stored only with the name &quot;{building.buildingName}&quot; and not linked
						to this building yet. {building.unlinkedRecords === 1 ? "It" : "They"} would keep the old name and be listed apart from this building. Ask for them to be linked
						before renaming.
						{building.legacyRequests > 0 && (
							<>
								{" "}
								Of these, {building.legacyRequests} {building.legacyRequests === 1 ? "is an old inventory request" : "are old inventory requests"} known only from the text of its reason; {building.legacyRequests === 1 ? "it is" : "they are"} matched to this building in Usage by Building and will follow the new name there.
							</>
						)}
					</p>
				)}
				<div className='grid gap-2'>
					<Label htmlFor={`rename-${building.id}`}>Building Name</Label>
					<Input id={`rename-${building.id}`} value={name} onChange={(e) => setName(e.target.value)} />
				</div>
				<DialogFooter className='gap-2'>
					<Button type='button' variant='outline' onClick={() => setOpen(false)}>
						Cancel
					</Button>
					<PendingButton type='button' onClick={save} pending={rename.pending} disabled={!name.trim() || name.trim() === building.buildingName}>
						Save
					</PendingButton>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
