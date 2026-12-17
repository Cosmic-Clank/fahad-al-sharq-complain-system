"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { AsyncAlertDialog, AsyncAlertDialogAction } from "@/components/ui/async-alert-dialog";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Loading } from "@/components/ui/loading";
import { AlertTriangle, ChevronLeft, ChevronRight, Coins, Pencil, Plus, Trash2, Wallet } from "lucide-react";
import { toast } from "@/lib/notify";
import { ALLOWANCE_TYPES, ALLOWANCE_TYPE_LABELS, PAY_KINDS, PAY_KIND_LABELS, allowanceAppliesInMonth, allowanceName, type AllowanceTypeValue, type PayKind } from "@/lib/hr-allowances";
import { deleteEmployeeAllowance, deleteMonthlyPayment, saveEmployeeAllowance, saveMonthlyPayment } from "../actions";

export interface AllowanceRow {
	id: number;
	type: AllowanceTypeValue;
	customName: string | null;
	amount: number;
	details: string | null;
	effectiveFrom: string;
	endMonth: string | null;
}

export interface PaymentRow {
	id: number;
	kind: PayKind;
	amount: number;
	month: string;
	note: string | null;
}

const aed = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sum = (xs: number[]) => Math.round(xs.reduce((s, n) => s + Math.round(n * 100), 0)) / 100;

interface Props {
	userId: number;
	month: string;
	monthText: string;
	prevMonth: string;
	nextMonth: string;
	/** the older lump sum EmployeeProfile.allowances, counted in every month, not itemised */
	general: number;
	allowances: AllowanceRow[];
	payments: PaymentRow[];
}

const blankAllowance = (month: string) => ({ type: "HOUSING" as AllowanceTypeValue, customName: "", amount: "", details: "", effectiveFrom: month, endMonth: "" });
const blankPayment = (month: string) => ({ kind: "BONUS" as PayKind, amount: "", month, note: "" });

export default function AllowancesSection({ userId, month, monthText, prevMonth, nextMonth, general, allowances, payments }: Props) {
	const router = useRouter();
	const pathname = usePathname();
	const hrProfileHref = pathname.replace(/\/allowances\/?$/, "/hr");

	const [isSaving, setIsSaving] = useState(false);
	const [allowanceDialogOpen, setAllowanceDialogOpen] = useState(false);
	const [editingAllowanceId, setEditingAllowanceId] = useState<number | null>(null);
	const [allowanceForm, setAllowanceForm] = useState(blankAllowance(month));
	const [paymentDialogOpen, setPaymentDialogOpen] = useState(false);
	const [editingPaymentId, setEditingPaymentId] = useState<number | null>(null);
	const [paymentForm, setPaymentForm] = useState(blankPayment(month));

	const active = allowances.filter((a) => allowanceAppliesInMonth(a, month));
	const allowancesTotal = sum([general, ...active.map((a) => a.amount)]);
	const paymentsTotal = sum(payments.map((p) => p.amount));
	const doubleCountRisk = general > 0 && allowances.length > 0;

	const run = async (fn: () => Promise<{ success: boolean; message: string }>, onOk?: () => void) => {
		setIsSaving(true);
		try {
			const result = await fn();
			if (result.success) {
				toast.success(result.message);
				onOk?.();
				router.refresh();
			} else {
				toast.error(result.message);
			}
		} catch (error) {
			console.error("Allowance action failed:", error);
			toast.error("Something went wrong. Please try again.");
		} finally {
			setIsSaving(false);
		}
	};

	const openAddAllowance = () => {
		setEditingAllowanceId(null);
		setAllowanceForm(blankAllowance(month));
		setAllowanceDialogOpen(true);
	};
	const openEditAllowance = (a: AllowanceRow) => {
		setEditingAllowanceId(a.id);
		setAllowanceForm({ type: a.type, customName: a.customName ?? "", amount: String(a.amount), details: a.details ?? "", effectiveFrom: a.effectiveFrom, endMonth: a.endMonth ?? "" });
		setAllowanceDialogOpen(true);
	};
	const saveAllowance = () =>
		run(
			() => {
				const fd = new FormData();
				if (editingAllowanceId) fd.append("id", String(editingAllowanceId));
				fd.append("userId", String(userId));
				fd.append("type", allowanceForm.type);
				fd.append("customName", allowanceForm.type === "OTHER" ? allowanceForm.customName : "");
				fd.append("amount", allowanceForm.amount);
				fd.append("details", allowanceForm.details);
				fd.append("effectiveFrom", allowanceForm.effectiveFrom);
				fd.append("endMonth", allowanceForm.endMonth);
				return saveEmployeeAllowance(fd);
			},
			() => setAllowanceDialogOpen(false)
		);

	const openAddPayment = () => {
		setEditingPaymentId(null);
		setPaymentForm(blankPayment(month));
		setPaymentDialogOpen(true);
	};
	const openEditPayment = (p: PaymentRow) => {
		setEditingPaymentId(p.id);
		setPaymentForm({ kind: p.kind, amount: String(p.amount), month: p.month, note: p.note ?? "" });
		setPaymentDialogOpen(true);
	};
	const savePayment = () =>
		run(
			() => {
				const fd = new FormData();
				if (editingPaymentId) fd.append("id", String(editingPaymentId));
				fd.append("userId", String(userId));
				fd.append("kind", paymentForm.kind);
				fd.append("amount", paymentForm.amount);
				fd.append("month", paymentForm.month);
				fd.append("note", paymentForm.note);
				return saveMonthlyPayment(fd);
			},
			() => setPaymentDialogOpen(false)
		);

	// Called as a function, not rendered as <DeleteButton/>: a component defined here would be a new type on every render and lose its open/pending state
	const renderDeleteButton = ({ title, description, onConfirm }: { title: string; description: string; onConfirm: () => unknown }) => (
		<AsyncAlertDialog>
			<AlertDialogTrigger asChild>
				<Button variant='ghost' size='sm' className='text-red-600' aria-label={title}>
					<Trash2 className='w-3.5 h-3.5' />
				</Button>
			</AlertDialogTrigger>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>{title}</AlertDialogTitle>
					<AlertDialogDescription>{description}</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogFooter>
					<AlertDialogCancel>Cancel</AlertDialogCancel>
					<AsyncAlertDialogAction onClick={onConfirm} className='bg-red-600 hover:bg-red-700'>
						Delete
					</AsyncAlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AsyncAlertDialog>
	);

	return (
		<div className='space-y-4'>
			{/* ───────── Recurring allowances ───────── */}
			<div className='space-y-3'>
				<div className='flex items-start justify-between gap-3 flex-wrap'>
					<div>
						<h2 className='text-lg font-semibold flex items-center gap-2'>
							<Wallet className='w-5 h-5 text-primary' /> Monthly allowances
						</h2>
						<p className='text-sm text-gray-500 max-w-2xl'>Part of the salary package, paid every month: housing, transportation, phone, or another named allowance. Each counts in every payslip from its first month until its last month (or until changed).</p>
					</div>
					<Button onClick={openAddAllowance} size='sm'>
						<Plus className='w-4 h-4 mr-1' /> Add allowance
					</Button>
				</div>

				{doubleCountRisk && (
					<div className='flex items-start gap-2 text-sm bg-amber-50 border border-amber-200 text-amber-800 rounded-md p-3'>
						<AlertTriangle className='w-4 h-4 mt-0.5 shrink-0' />
						<span>
							This employee still has a general (not itemised) allowance of AED {aed(general)} and itemised allowances. Both are counted. If the itemised ones replace it, set the general allowance to 0 in the{" "}
							<Link href={hrProfileHref} className='underline font-medium'>
								HR Profile
							</Link>{" "}
							tab so nothing is counted twice.
						</span>
					</div>
				)}

				<Card className='p-0 overflow-hidden'>
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>Allowance</TableHead>
								<TableHead>Details</TableHead>
								<TableHead className='text-right'>Amount / month</TableHead>
								<TableHead>From</TableHead>
								<TableHead>Until</TableHead>
								<TableHead>In {monthText}</TableHead>
								<TableHead></TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{general > 0 && (
								<TableRow className='bg-gray-50/60'>
									<TableCell className='font-medium'>General allowance (not itemised)</TableCell>
									<TableCell className='text-sm text-gray-600'>The single allowance amount recorded before allowances were itemised. Counted in every month.</TableCell>
									<TableCell className='text-right font-medium'>{aed(general)}</TableCell>
									<TableCell className='text-gray-500'>-</TableCell>
									<TableCell className='text-gray-500'>-</TableCell>
									<TableCell className='text-green-700 text-sm'>Yes</TableCell>
									<TableCell className='text-right'>
										<Button variant='ghost' size='sm' asChild aria-label='Edit the general allowance in the HR Profile tab'>
											<Link href={hrProfileHref}>
												<Pencil className='w-3.5 h-3.5' />
											</Link>
										</Button>
									</TableCell>
								</TableRow>
							)}
							{allowances.length === 0 && general === 0 && (
								<TableRow>
									<TableCell colSpan={7} className='text-center text-sm text-gray-500 py-8'>
										No allowances recorded.
									</TableCell>
								</TableRow>
							)}
							{allowances.map((a) => {
								const applies = allowanceAppliesInMonth(a, month);
								return (
									<TableRow key={a.id}>
										<TableCell className='font-medium'>{allowanceName(a)}</TableCell>
										<TableCell className='text-sm text-gray-600'>{a.details ?? "-"}</TableCell>
										<TableCell className='text-right font-medium'>{aed(a.amount)}</TableCell>
										<TableCell className='whitespace-nowrap' translate='no'>
											{a.effectiveFrom}
										</TableCell>
										<TableCell className='whitespace-nowrap' translate='no'>
											{a.endMonth ?? "-"}
										</TableCell>
										<TableCell className={applies ? "text-green-700 text-sm" : "text-gray-400 text-sm"}>{applies ? "Yes" : "No"}</TableCell>
										<TableCell className='text-right whitespace-nowrap'>
											<Button variant='ghost' size='sm' onClick={() => openEditAllowance(a)} aria-label='Edit allowance'>
												<Pencil className='w-3.5 h-3.5' />
											</Button>
											{renderDeleteButton({
												title: "Delete allowance?",
												description: `${allowanceName(a)} of AED ${aed(a.amount)} will disappear from every payslip month it covered (${a.effectiveFrom}${a.endMonth ? ` to ${a.endMonth}` : " onwards"}). To stop it from a month on, edit it and set its last month instead.`,
												onConfirm: () => run(() => deleteEmployeeAllowance(a.id)),
											})}
										</TableCell>
									</TableRow>
								);
							})}
						</TableBody>
						{(allowances.length > 0 || general > 0) && (
							<TableFooter>
								<TableRow className='font-bold'>
									<TableCell colSpan={2}>Total allowances in {monthText}</TableCell>
									<TableCell className='text-right'>{aed(allowancesTotal)}</TableCell>
									<TableCell colSpan={4}></TableCell>
								</TableRow>
							</TableFooter>
						)}
					</Table>
				</Card>
			</div>

			{/* ───────── Monthly payments ───────── */}
			<div className='space-y-3'>
				<div className='flex items-start justify-between gap-3 flex-wrap'>
					<div>
						<h2 className='text-lg font-semibold flex items-center gap-2'>
							<Coins className='w-5 h-5 text-primary' /> Bonuses, incentives and overtime
						</h2>
						<p className='text-sm text-gray-500 max-w-2xl'>Paid in the month they are recorded for (they change from month to month). Each is added to that month&apos;s payslip.</p>
					</div>
					<div className='flex items-center gap-2'>
						<Button variant='outline' size='sm' asChild aria-label='Previous month'>
							<Link href={`?month=${prevMonth}`}>
								<ChevronLeft className='w-4 h-4' />
							</Link>
						</Button>
						<span className='text-sm font-semibold min-w-32 text-center' translate='no'>
							{monthText}
						</span>
						<Button variant='outline' size='sm' asChild aria-label='Next month'>
							<Link href={`?month=${nextMonth}`}>
								<ChevronRight className='w-4 h-4' />
							</Link>
						</Button>
						<Button onClick={openAddPayment} size='sm'>
							<Plus className='w-4 h-4 mr-1' /> Add payment
						</Button>
					</div>
				</div>

				{payments.length === 0 ? (
					<Card className='p-8 text-center text-gray-500 text-sm'>Nothing recorded for {monthText}.</Card>
				) : (
					<Card className='p-0 overflow-hidden'>
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>Type</TableHead>
									<TableHead>Details</TableHead>
									<TableHead className='text-right'>Amount</TableHead>
									<TableHead></TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{payments.map((p) => (
									<TableRow key={p.id}>
										<TableCell className='font-medium'>{PAY_KIND_LABELS[p.kind]}</TableCell>
										<TableCell className='text-sm text-gray-600'>{p.note ?? "-"}</TableCell>
										<TableCell className='text-right font-medium text-green-700'>{aed(p.amount)}</TableCell>
										<TableCell className='text-right whitespace-nowrap'>
											<Button variant='ghost' size='sm' onClick={() => openEditPayment(p)} aria-label='Edit payment'>
												<Pencil className='w-3.5 h-3.5' />
											</Button>
											{renderDeleteButton({ title: "Delete payment?", description: `${PAY_KIND_LABELS[p.kind]} of AED ${aed(p.amount)} for ${monthText}. It will disappear from that month's payslip.`, onConfirm: () => run(() => deleteMonthlyPayment(p.id)) })}
										</TableCell>
									</TableRow>
								))}
							</TableBody>
							<TableFooter>
								<TableRow className='font-bold'>
									<TableCell colSpan={2}>Total for {monthText}</TableCell>
									<TableCell className='text-right'>{aed(paymentsTotal)}</TableCell>
									<TableCell></TableCell>
								</TableRow>
							</TableFooter>
						</Table>
					</Card>
				)}
			</div>

			{/* ───────── Allowance dialog ───────── */}
			<Dialog open={allowanceDialogOpen} onOpenChange={setAllowanceDialogOpen}>
				<DialogContent className='max-w-md'>
					<DialogHeader>
						<DialogTitle>{editingAllowanceId ? "Edit allowance" : "Add allowance"}</DialogTitle>
						<DialogDescription>A monthly allowance that is part of the package. To change an amount from a later month, set the last month of the old one and add a new one.</DialogDescription>
					</DialogHeader>
					<div className='space-y-3 py-2'>
						<div className='space-y-1'>
							<Label>Type</Label>
							<Select value={allowanceForm.type} onValueChange={(v) => setAllowanceForm({ ...allowanceForm, type: v as AllowanceTypeValue })} disabled={isSaving}>
								<SelectTrigger>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{ALLOWANCE_TYPES.map((t) => (
										<SelectItem key={t} value={t}>
											{ALLOWANCE_TYPE_LABELS[t]}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
						{allowanceForm.type === "OTHER" && (
							<div className='space-y-1'>
								<Label htmlFor='allowance-name'>
									Name <span className='text-red-500'>*</span>
								</Label>
								<Input id='allowance-name' value={allowanceForm.customName} onChange={(e) => setAllowanceForm({ ...allowanceForm, customName: e.target.value })} placeholder='e.g. Food allowance' maxLength={80} disabled={isSaving} />
							</div>
						)}
						<div className='space-y-1'>
							<Label htmlFor='allowance-amount'>
								Amount per month (AED) <span className='text-red-500'>*</span>
							</Label>
							<Input id='allowance-amount' type='number' min='0' step='0.01' value={allowanceForm.amount} onChange={(e) => setAllowanceForm({ ...allowanceForm, amount: e.target.value })} disabled={isSaving} />
						</div>
						<div className='grid grid-cols-2 gap-3'>
							<div className='space-y-1'>
								<Label htmlFor='allowance-from'>
									First month <span className='text-red-500'>*</span>
								</Label>
								<Input id='allowance-from' type='month' value={allowanceForm.effectiveFrom} onChange={(e) => setAllowanceForm({ ...allowanceForm, effectiveFrom: e.target.value })} disabled={isSaving} />
							</div>
							<div className='space-y-1'>
								<Label htmlFor='allowance-until'>Last month</Label>
								<Input id='allowance-until' type='month' value={allowanceForm.endMonth} onChange={(e) => setAllowanceForm({ ...allowanceForm, endMonth: e.target.value })} disabled={isSaving} />
							</div>
						</div>
						<p className='text-xs text-gray-500'>Earlier months are not affected. Leave the last month empty while the allowance continues.</p>
						<div className='space-y-1'>
							<Label htmlFor='allowance-details'>Details</Label>
							<Textarea id='allowance-details' value={allowanceForm.details} onChange={(e) => setAllowanceForm({ ...allowanceForm, details: e.target.value })} rows={2} maxLength={500} disabled={isSaving} />
						</div>
					</div>
					<DialogFooter>
						<Button variant='outline' onClick={() => setAllowanceDialogOpen(false)} disabled={isSaving}>
							Cancel
						</Button>
						<Button onClick={saveAllowance} disabled={isSaving}>
							{isSaving ? (
								<>
									<Loading />
									Saving...
								</>
							) : editingAllowanceId ? (
								"Save Changes"
							) : (
								"Add allowance"
							)}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>

			{/* ───────── Payment dialog ───────── */}
			<Dialog open={paymentDialogOpen} onOpenChange={setPaymentDialogOpen}>
				<DialogContent className='max-w-md'>
					<DialogHeader>
						<DialogTitle>{editingPaymentId ? "Edit payment" : "Add payment"}</DialogTitle>
						<DialogDescription>A bonus, incentive or overtime payment, added to the payslip of the month you choose.</DialogDescription>
					</DialogHeader>
					<div className='space-y-3 py-2'>
						<div className='space-y-1'>
							<Label>Type</Label>
							<Select value={paymentForm.kind} onValueChange={(v) => setPaymentForm({ ...paymentForm, kind: v as PayKind })} disabled={isSaving}>
								<SelectTrigger>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{PAY_KINDS.map((k) => (
										<SelectItem key={k} value={k}>
											{PAY_KIND_LABELS[k]}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
						<div className='grid grid-cols-2 gap-3'>
							<div className='space-y-1'>
								<Label htmlFor='payment-amount'>
									Amount (AED) <span className='text-red-500'>*</span>
								</Label>
								<Input id='payment-amount' type='number' min='0' step='0.01' value={paymentForm.amount} onChange={(e) => setPaymentForm({ ...paymentForm, amount: e.target.value })} disabled={isSaving} />
							</div>
							<div className='space-y-1'>
								<Label htmlFor='payment-month'>
									Payslip month <span className='text-red-500'>*</span>
								</Label>
								<Input id='payment-month' type='month' value={paymentForm.month} onChange={(e) => setPaymentForm({ ...paymentForm, month: e.target.value })} disabled={isSaving} />
							</div>
						</div>
						<div className='space-y-1'>
							<Label htmlFor='payment-note'>Details</Label>
							<Textarea id='payment-note' value={paymentForm.note} onChange={(e) => setPaymentForm({ ...paymentForm, note: e.target.value })} rows={2} maxLength={500} placeholder='e.g. 12 hours of overtime' disabled={isSaving} />
						</div>
					</div>
					<DialogFooter>
						<Button variant='outline' onClick={() => setPaymentDialogOpen(false)} disabled={isSaving}>
							Cancel
						</Button>
						<Button onClick={savePayment} disabled={isSaving}>
							{isSaving ? (
								<>
									<Loading />
									Saving...
								</>
							) : editingPaymentId ? (
								"Save Changes"
							) : (
								"Add payment"
							)}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
}
