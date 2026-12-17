"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Pencil, Plus, Power, PowerOff, Truck } from "lucide-react";
import { toast } from "@/lib/notify";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import EmptyState from "@/components/EmptyState";
import PageHeader from "@/components/PageHeader";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Loading } from "@/components/ui/loading";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LinkRow } from "@/components/ui/link-row";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { AsyncAlertDialog, AsyncAlertDialogAction } from "@/components/ui/async-alert-dialog";
import { inventoryBasePath } from "@/lib/inventory-paths";
import { createSupplier, setSupplierActive, updateSupplier, type SupplierInput, type SupplierRow } from "./supplier-actions";

const EMPTY: Required<SupplierInput> = { name: "", contactPerson: "", phone: "", email: "", address: "", trn: "", notes: "" };

export default function SuppliersClient({ suppliers, role }: { suppliers: SupplierRow[]; role: "admin" | "inventory_manager" }) {
	const [editing, setEditing] = React.useState<SupplierRow | "new" | null>(null);
	const base = inventoryBasePath(role);

	return (
		<div className='p-4 space-y-4'>
			<PageHeader
				icon={Truck}
				title='Suppliers'
				description='The companies you buy stock from. Purchase orders are sent to these suppliers.'
				action={
					<Button className='gap-2' onClick={() => setEditing("new")}>
						<Plus className='h-4 w-4' />
						Add Supplier
					</Button>
				}
			/>

			{suppliers.length === 0 ? (
				<EmptyState>No suppliers yet. Click &ldquo;Add Supplier&rdquo;.</EmptyState>
			) : (
				<Card className='p-0 overflow-hidden'>
					<div className='overflow-x-auto'>
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>Supplier</TableHead>
									<TableHead>Contact</TableHead>
									<TableHead>TRN</TableHead>
									<TableHead className='text-right'>Orders</TableHead>
									<TableHead>Status</TableHead>
									<TableHead className='text-right'>Actions</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{suppliers.map((s) => (
									<LinkRow href={s.totalOrders > 0 ? `${base}/purchase-orders?supplier=${s.id}` : null} key={s.id} className={s.isActive ? undefined : "text-muted-foreground"}>
										<TableCell>
											<span className='font-medium'>{s.name}</span>
											{s.address && <span className='block text-xs text-gray-500 max-w-64 truncate'>{s.address}</span>}
										</TableCell>
										<TableCell className='text-sm'>
											{s.contactPerson && <span className='block'>{s.contactPerson}</span>}
											{s.phone && <span className='block text-gray-600'>{s.phone}</span>}
											{s.email && <span className='block text-gray-600'>{s.email}</span>}
											{!s.contactPerson && !s.phone && !s.email && <span className='text-gray-400'>-</span>}
										</TableCell>
										<TableCell className='text-sm'>{s.trn ?? <span className='text-gray-400'>-</span>}</TableCell>
										<TableCell className='text-right text-sm whitespace-nowrap'>
											{s.totalOrders > 0 ? (
												<Link href={`${base}/purchase-orders?supplier=${s.id}`} className='text-primary hover:underline'>
													{s.totalOrders} order{s.totalOrders === 1 ? "" : "s"}
													{s.openOrders > 0 && ` · ${s.openOrders} open`}
												</Link>
											) : (
												<span className='text-gray-400'>None</span>
											)}
										</TableCell>
										<TableCell>
											{s.isActive ? <Badge className='bg-green-100 text-green-800 hover:bg-green-100'>Active</Badge> : <Badge variant='secondary'>Inactive</Badge>}
										</TableCell>
										<TableCell className='text-right'>
											<div className='flex justify-end gap-2'>
												<Button variant='outline' size='sm' className='gap-1' onClick={() => setEditing(s)}>
													<Pencil className='h-3.5 w-3.5' />
													Edit
												</Button>
												<ActiveToggleButton supplier={s} />
											</div>
										</TableCell>
									</LinkRow>
								))}
							</TableBody>
						</Table>
					</div>
				</Card>
			)}

			<SupplierDialog supplier={editing} onClose={() => setEditing(null)} />
		</div>
	);
}

/** Add (supplier = "new") or edit a supplier. Also used from the purchase-order form. */
export function SupplierDialog({ supplier, onClose, onCreated }: { supplier: SupplierRow | "new" | null; onClose: () => void; onCreated?: (id: number, name: string) => void }) {
	const router = useRouter();
	const [values, setValues] = React.useState<Required<SupplierInput>>(EMPTY);
	const [saving, setSaving] = React.useState(false);
	const isNew = supplier === "new";

	React.useEffect(() => {
		if (supplier === "new") setValues(EMPTY);
		else if (supplier)
			setValues({
				name: supplier.name,
				contactPerson: supplier.contactPerson ?? "",
				phone: supplier.phone ?? "",
				email: supplier.email ?? "",
				address: supplier.address ?? "",
				trn: supplier.trn ?? "",
				notes: supplier.notes ?? "",
			});
	}, [supplier]);

	const set = (field: keyof SupplierInput) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setValues((v) => ({ ...v, [field]: e.target.value }));

	const save = async () => {
		if (!values.name.trim()) {
			toast.error("Please enter the supplier's name.");
			return;
		}
		setSaving(true);
		try {
			const result: { success: boolean; message: string; id?: number } = isNew ? await createSupplier(values) : await updateSupplier((supplier as SupplierRow).id, values);
			if (!result.success) {
				toast.error(result.message);
				return;
			}
			toast.success(result.message);
			if (isNew && result.id && onCreated) onCreated(result.id, values.name.trim());
			onClose();
			router.refresh();
		} catch (error) {
			console.error("Action failed:", error);
			toast.error("Something went wrong. Please try again.");
		} finally {
			setSaving(false);
		}
	};

	return (
		<Dialog open={supplier !== null} onOpenChange={(open) => !open && !saving && onClose()}>
			<DialogContent className='sm:max-w-lg'>
				<DialogHeader>
					<DialogTitle>{isNew ? "Add a supplier" : "Edit supplier"}</DialogTitle>
					<DialogDescription>Only the name is required. The other details are printed on purchase orders.</DialogDescription>
				</DialogHeader>
				<div className='grid gap-3'>
					<div className='grid gap-1.5'>
						<Label htmlFor='sup-name'>
							Name <span className='text-red-500'>*</span>
						</Label>
						<Input id='sup-name' value={values.name} onChange={set("name")} placeholder='e.g. Gulf Cooling Supplies LLC' maxLength={120} />
					</div>
					<div className='grid gap-3 sm:grid-cols-2'>
						<div className='grid gap-1.5'>
							<Label htmlFor='sup-contact'>Contact person</Label>
							<Input id='sup-contact' value={values.contactPerson} onChange={set("contactPerson")} maxLength={120} />
						</div>
						<div className='grid gap-1.5'>
							<Label htmlFor='sup-phone'>Phone</Label>
							<Input id='sup-phone' value={values.phone} onChange={set("phone")} placeholder='+971 …' maxLength={40} />
						</div>
						<div className='grid gap-1.5'>
							<Label htmlFor='sup-email'>Email</Label>
							<Input id='sup-email' type='email' value={values.email} onChange={set("email")} maxLength={120} />
						</div>
						<div className='grid gap-1.5'>
							<Label htmlFor='sup-trn'>TRN (VAT number)</Label>
							<Input id='sup-trn' value={values.trn} onChange={set("trn")} maxLength={30} />
						</div>
					</div>
					<div className='grid gap-1.5'>
						<Label htmlFor='sup-address'>Address</Label>
						<Input id='sup-address' value={values.address} onChange={set("address")} maxLength={300} />
					</div>
					<div className='grid gap-1.5'>
						<Label htmlFor='sup-notes'>Notes</Label>
						<Textarea id='sup-notes' value={values.notes} onChange={set("notes")} rows={2} maxLength={1000} placeholder='Payment terms, what they supply, …' />
					</div>
				</div>
				<DialogFooter>
					<Button variant='outline' onClick={onClose} disabled={saving}>
						Cancel
					</Button>
					<Button onClick={save} disabled={saving}>
						{saving ? <Loading /> : isNew ? "Add Supplier" : "Save"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

function ActiveToggleButton({ supplier }: { supplier: SupplierRow }) {
	const router = useRouter();
	const [busy, setBusy] = React.useState(false);
	const deactivating = supplier.isActive;

	const confirm = async () => {
		setBusy(true);
		try {
			const result = await setSupplierActive(supplier.id, !deactivating);
			if (result.success) {
				toast.success(result.message);
				router.refresh();
			} else {
				toast.error(result.message);
			}
		} catch (error) {
			console.error("Action failed:", error);
			toast.error("Something went wrong. Please try again.");
		} finally {
			setBusy(false);
		}
	};

	return (
		<AsyncAlertDialog>
			<AlertDialogTrigger asChild>
				<Button variant={deactivating ? "outline" : "default"} size='sm' className='gap-1' disabled={busy}>
					{deactivating ? <PowerOff className='h-3.5 w-3.5' /> : <Power className='h-3.5 w-3.5' />}
					{deactivating ? "Deactivate" : "Reactivate"}
				</Button>
			</AlertDialogTrigger>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>{deactivating ? "Deactivate supplier" : "Reactivate supplier"}</AlertDialogTitle>
					<AlertDialogDescription>
						{deactivating ? (
							<>
								New purchase orders can&apos;t be made to <span className='font-semibold'>{supplier.name}</span>. Their existing orders stay as they are, and you can reactivate them any time.
							</>
						) : (
							<>
								<span className='font-semibold'>{supplier.name}</span> can get new purchase orders again.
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
