"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus, Ruler, Trash2 } from "lucide-react";
import { toast } from "@/lib/notify";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PendingButton } from "@/components/ui/pending-button";
import { Card } from "@/components/ui/card";
import PageHeader from "@/components/PageHeader";
import EmptyState from "@/components/EmptyState";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { BUILT_IN_UNITS } from "@/lib/inventory-units";
import { customUnitSchema, MAX_UNIT_LABEL, MAX_UNIT_NAME, type CustomUnitRow } from "@/lib/inventory-unit-admin";
import { createCustomUnit, deleteCustomUnit, setCustomUnitActive, updateCustomUnit } from "./inventory-unit-actions";

type DialogState = { mode: "create" } | { mode: "edit"; unit: CustomUnitRow } | null;

export default function UnitsClient({ units }: { units: CustomUnitRow[] }) {
	const router = useRouter();
	const [dialog, setDialog] = React.useState<DialogState>(null);
	const [deleting, setDeleting] = React.useState<CustomUnitRow | null>(null);
	const [busyId, setBusyId] = React.useState<number | null>(null);

	const toggleActive = async (unit: CustomUnitRow) => {
		setBusyId(unit.id);
		try {
			const result = await setCustomUnitActive(unit.id, !unit.isActive);
			if (result.success) {
				toast.success(result.message);
				router.refresh();
			} else toast.error(result.message);
		} catch (error) {
			console.error("Action failed:", error);
			toast.error("Something went wrong. Please try again.");
		} finally {
			setBusyId(null);
		}
	};

	const confirmDelete = async () => {
		if (!deleting) return;
		setBusyId(deleting.id);
		try {
			const result = await deleteCustomUnit(deleting.id);
			if (result.success) {
				toast.success(result.message);
				setDeleting(null);
				router.refresh();
			} else toast.error(result.message);
		} catch (error) {
			console.error("Action failed:", error);
			toast.error("Something went wrong. Please try again.");
		} finally {
			setBusyId(null);
		}
	};

	return (
		<div className='p-4 space-y-4'>
			<PageHeader
				icon={Ruler}
				title='Units of Measure'
				description={<>The units an item can be counted in. Add your own if the built-in ones don&apos;t fit.</>}
				action={
					<Button className='gap-2' onClick={() => setDialog({ mode: "create" })}>
						<Plus className='h-4 w-4' />
						Add unit
					</Button>
				}
			/>

			<h2 className='text-lg font-semibold'>Built-in units</h2>
			<Card className='p-0 overflow-hidden'>
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead>Name</TableHead>
							<TableHead>Arabic name</TableHead>
							<TableHead>Shown as</TableHead>
							<TableHead>Decimals</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{BUILT_IN_UNITS.map((u) => (
							<TableRow key={u.key}>
								<TableCell className='font-medium'>{u.name}</TableCell>
								<TableCell dir='rtl' className='text-right'>{u.nameAr}</TableCell>
								<TableCell>
									{u.label} <span className='text-gray-400'>/</span> <span dir='rtl'>{u.labelAr}</span>
								</TableCell>
								<TableCell>{u.decimals ? <Badge variant='secondary'>Allowed</Badge> : <span className='text-gray-500'>Whole numbers only</span>}</TableCell>
							</TableRow>
						))}
					</TableBody>
				</Table>
			</Card>

			<h2 className='text-lg font-semibold'>Your units</h2>
			{units.length === 0 ? (
				<EmptyState>No custom units yet. Use &quot;Add unit&quot; to create one.</EmptyState>
			) : (
				<Card className='p-0 overflow-hidden'>
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>Name</TableHead>
								<TableHead>Arabic name</TableHead>
								<TableHead>Shown as</TableHead>
								<TableHead>Decimals</TableHead>
								<TableHead>Used by</TableHead>
								<TableHead>Status</TableHead>
								<TableHead className='text-right'>Actions</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{units.map((u) => {
								const used = u.items + u.orderLines;
								return (
									<TableRow key={u.id} className={u.isActive ? undefined : "text-gray-500"}>
										<TableCell className='font-medium'>{u.name}</TableCell>
										<TableCell dir='rtl' className='text-right'>{u.nameAr ?? "-"}</TableCell>
										<TableCell>
											{u.shortLabel}
											{u.shortLabelAr ? (
												<>
													{" "}
													<span className='text-gray-400'>/</span> <span dir='rtl'>{u.shortLabelAr}</span>
												</>
											) : null}
										</TableCell>
										<TableCell>{u.allowsDecimals ? <Badge variant='secondary'>Allowed</Badge> : <span className='text-gray-500'>Whole numbers only</span>}</TableCell>
										<TableCell>
											{u.items} item{u.items === 1 ? "" : "s"}
											{u.orderLines > 0 ? `, ${u.orderLines} order line${u.orderLines === 1 ? "" : "s"}` : ""}
										</TableCell>
										<TableCell>{u.isActive ? <Badge className='bg-green-600 hover:bg-green-600'>Active</Badge> : <Badge variant='outline'>Deactivated</Badge>}</TableCell>
										<TableCell className='text-right whitespace-nowrap'>
											<Button variant='ghost' size='sm' onClick={() => setDialog({ mode: "edit", unit: u })} disabled={busyId === u.id} aria-label={`Edit ${u.name}`}>
												<Pencil className='h-4 w-4' />
											</Button>
											<PendingButton variant='outline' size='sm' onClick={() => toggleActive(u)} pending={busyId === u.id}>
												{u.isActive ? "Deactivate" : "Reactivate"}
											</PendingButton>
											{used === 0 && (
												<Button variant='ghost' size='sm' onClick={() => setDeleting(u)} disabled={busyId === u.id} aria-label={`Delete ${u.name}`}>
													<Trash2 className='h-4 w-4 text-red-600' />
												</Button>
											)}
										</TableCell>
									</TableRow>
								);
							})}
						</TableBody>
					</Table>
				</Card>
			)}
			<p className='text-xs text-gray-500'>A unit that items use can&apos;t be deleted. Deactivate it instead. A deactivated unit stays on the items that already use it but can&apos;t be picked for new ones.</p>

			<UnitDialog state={dialog} onClose={() => setDialog(null)} />

			<AlertDialog open={deleting !== null} onOpenChange={(open) => !open && busyId === null && setDeleting(null)}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Delete unit?</AlertDialogTitle>
						<AlertDialogDescription>&quot;{deleting?.name}&quot; is not used by any item and will be removed for good.</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter className='gap-2'>
						<AlertDialogCancel disabled={busyId !== null}>Cancel</AlertDialogCancel>
						<AlertDialogAction asChild>
							<PendingButton
								pending={deleting !== null && busyId === deleting.id}
								disabled={busyId !== null}
								className='bg-red-600 hover:bg-red-700'
								onClick={(e) => {
									e.preventDefault(); // keep the dialog open, with the spinner, until the server answers
									void confirmDelete();
								}}>
								Delete Unit
							</PendingButton>
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}

type FormState = { name: string; nameAr: string; shortLabel: string; shortLabelAr: string; allowsDecimals: boolean };
const EMPTY: FormState = { name: "", nameAr: "", shortLabel: "", shortLabelAr: "", allowsDecimals: false };

function UnitDialog({ state, onClose }: { state: DialogState; onClose: () => void }) {
	const router = useRouter();
	const [saving, setSaving] = React.useState(false);
	const [values, setValues] = React.useState<FormState>(EMPTY);
	const [error, setError] = React.useState<string | null>(null);

	React.useEffect(() => {
		if (!state) return;
		setError(null);
		setValues(state.mode === "edit" ? { name: state.unit.name, nameAr: state.unit.nameAr ?? "", shortLabel: state.unit.shortLabel, shortLabelAr: state.unit.shortLabelAr ?? "", allowsDecimals: state.unit.allowsDecimals } : EMPTY);
	}, [state]);

	const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setValues((v) => ({ ...v, [key]: value }));

	const submit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!state) return;
		const checked = customUnitSchema.safeParse(values);
		if (!checked.success) {
			setError(checked.error.errors[0].message);
			return;
		}
		setError(null);
		setSaving(true);
		try {
			const result = state.mode === "create" ? await createCustomUnit(values) : await updateCustomUnit(state.unit.id, values);
			if (!result.success) {
				setError(result.message);
				return;
			}
			toast.success(result.message);
			onClose();
			router.refresh();
		} catch (error) {
			console.error("Action failed:", error);
			toast.error("Something went wrong. Please try again.");
		} finally {
			setSaving(false);
		}
	};

	// Keep showing the last mode while the dialog fades out
	const lastState = React.useRef<DialogState>(null);
	if (state) lastState.current = state;
	const shown = state ?? lastState.current;

	return (
		<Dialog open={state !== null} onOpenChange={(open) => !open && !saving && onClose()}>
			<DialogContent className='sm:max-w-md'>
				<DialogHeader>
					<DialogTitle>{shown?.mode === "edit" ? "Edit unit" : "Add a unit"}</DialogTitle>
					<DialogDescription>The short label is what prints after a quantity, e.g. &quot;12 bag&quot;. The Arabic fields are optional.</DialogDescription>
				</DialogHeader>
				<form onSubmit={submit} className='grid gap-4'>
					<div className='grid grid-cols-2 gap-3'>
						<div className='grid gap-1.5'>
							<Label htmlFor='unit-name'>
								Name <span className='text-red-500'>*</span>
							</Label>
							<Input id='unit-name' placeholder='e.g. Bag' maxLength={MAX_UNIT_NAME} autoFocus value={values.name} onChange={(e) => set("name", e.target.value)} disabled={saving} />
						</div>
						<div className='grid gap-1.5'>
							<Label htmlFor='unit-name-ar'>Arabic name</Label>
							<Input id='unit-name-ar' dir='rtl' placeholder='كيس' maxLength={MAX_UNIT_NAME} value={values.nameAr} onChange={(e) => set("nameAr", e.target.value)} disabled={saving} />
						</div>
						<div className='grid gap-1.5'>
							<Label htmlFor='unit-label'>
								Short label <span className='text-red-500'>*</span>
							</Label>
							<Input id='unit-label' placeholder='e.g. bag' maxLength={MAX_UNIT_LABEL} value={values.shortLabel} onChange={(e) => set("shortLabel", e.target.value)} disabled={saving} />
						</div>
						<div className='grid gap-1.5'>
							<Label htmlFor='unit-label-ar'>Arabic short label</Label>
							<Input id='unit-label-ar' dir='rtl' placeholder='كيس' maxLength={MAX_UNIT_LABEL} value={values.shortLabelAr} onChange={(e) => set("shortLabelAr", e.target.value)} disabled={saving} />
						</div>
					</div>
					<label className='flex items-start gap-2 text-sm'>
						<input type='checkbox' className='mt-1' checked={values.allowsDecimals} onChange={(e) => set("allowsDecimals", e.target.checked)} disabled={saving} />
						<span>
							<span className='font-medium'>Allow decimals</span>
							<span className='block text-xs text-gray-500'>Tick for things measured in parts (e.g. 2.5 litres). Leave unticked for things counted whole (e.g. bags).</span>
						</span>
					</label>
					{error && (
						<p role='alert' className='text-sm text-red-600'>
							{error}
						</p>
					)}
					<DialogFooter>
						<Button type='button' variant='outline' onClick={onClose} disabled={saving}>
							Cancel
						</Button>
						<PendingButton type='submit' pending={saving}>
							{shown?.mode === "edit" ? "Save" : "Add Unit"}
						</PendingButton>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
