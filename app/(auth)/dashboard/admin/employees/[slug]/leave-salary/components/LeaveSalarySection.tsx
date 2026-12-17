"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { AsyncAlertDialog, AsyncAlertDialogAction } from "@/components/ui/async-alert-dialog";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Loading } from "@/components/ui/loading";
import { BadgeDollarSign, CheckCircle2, Pencil, Plus, Trash2, Wand2 } from "lucide-react";
import { toast } from "@/lib/notify";
import { formatLeaveDate } from "@/lib/hr-leave";
import { dailyRateOf, LEAVE_SALARY_STATUS_LABELS, LEAVE_SALARY_STATUS_STYLES, outstandingOf, suggestLeaveSalary, toFils, fromFils, totalsOf, type LeaveSalaryRow } from "@/lib/hr-leave-salary";
import DownloadPdfButton from "@/app/(auth)/dashboard/admin/hr/components/DownloadPdfButton";
import { exportLeaveSalaryPdf, exportLeaveSalaryXlsx } from "@/app/(auth)/dashboard/admin/hr/hrReportActions";
import { addLeaveSalaryInstalment, deleteLeaveSalaryInstalment, deleteLeaveSalaryPayment, saveLeaveSalaryPayment } from "../actions";

const aed = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = (s: string) => (s.trim() === "" ? 0 : Number(s));
const fixed = (n: number) => n.toFixed(2);

interface FormState {
	entitlementYear: string;
	basicSalary: string;
	leaveDays: string;
	amount: string;
	arrearsDays: string;
	arrearsAmount: string;
	paidAmount: string;
	paymentDate: string;
	notes: string;
}

export default function LeaveSalarySection({
	userId,
	fullName,
	rows,
	profileBasic,
	thisYear,
	today,
	autoAccrual,
}: {
	userId: number;
	fullName: string;
	rows: LeaveSalaryRow[];
	/** the basic salary in the employee's HR profile (suggested for new records) */
	profileBasic: number;
	thisYear: number;
	today: string;
	/** the older automatic accrual (1 month basic per completed year of service), shown for reference */
	autoAccrual: { balance: number; completedYears: number; isOverridden: boolean };
}) {
	const router = useRouter();
	const totals = totalsOf(rows);
	// Every payment of every record, newest date first
	const payments = rows
		.flatMap((r) => r.instalments.map((i) => ({ ...i, year: r.entitlementYear })))
		.sort((a, b) => (a.paidOn < b.paidOn ? 1 : a.paidOn > b.paidOn ? -1 : b.id - a.id));

	const [dialogOpen, setDialogOpen] = useState(false);
	const [editingId, setEditingId] = useState<number | null>(null);
	// The version of the record the open edit form was filled from: sent back so a save is refused if the record changed meanwhile
	const [editingVersion, setEditingVersion] = useState("");
	const [editingRow, setEditingRow] = useState<LeaveSalaryRow | null>(null);
	const [form, setForm] = useState<FormState>(emptyForm(thisYear, profileBasic));
	const [amountTouched, setAmountTouched] = useState(false);
	const [arrearsTouched, setArrearsTouched] = useState(false);
	const [isSaving, setIsSaving] = useState(false);

	const [payRow, setPayRow] = useState<LeaveSalaryRow | null>(null);
	const [payDate, setPayDate] = useState(today);
	const [payAmount, setPayAmount] = useState("");
	const [payNote, setPayNote] = useState("");
	const [isPaying, setIsPaying] = useState(false);

	function emptyForm(year: number, basic: number): FormState {
		const days = "30";
		return {
			entitlementYear: String(year),
			basicSalary: basic ? fixed(basic) : "",
			leaveDays: days,
			amount: basic ? fixed(suggestLeaveSalary(basic, 30)) : "",
			arrearsDays: "0",
			arrearsAmount: "0",
			paidAmount: "",
			paymentDate: "",
			notes: "",
		};
	}

	const openCreate = () => {
		setEditingId(null);
		setEditingVersion("");
		setEditingRow(null);
		setForm(emptyForm(thisYear, profileBasic));
		setAmountTouched(false);
		setArrearsTouched(false);
		setDialogOpen(true);
	};

	const openEdit = (r: LeaveSalaryRow) => {
		setEditingId(r.id);
		setEditingVersion(r.updatedAt);
		setEditingRow(r);
		setForm({
			entitlementYear: String(r.entitlementYear),
			basicSalary: fixed(r.basicSalary),
			leaveDays: String(r.leaveDays),
			amount: fixed(r.amount),
			arrearsDays: String(r.arrearsDays),
			arrearsAmount: fixed(r.arrearsAmount),
			paidAmount: "",
			paymentDate: "",
			notes: r.notes ?? "",
		});
		setAmountTouched(true);
		setArrearsTouched(true);
		setDialogOpen(true);
	};

	// Changing basic / days refreshes the suggested amounts unless the user typed their own figure.
	const update = (patch: Partial<FormState>) => {
		setForm((prev) => {
			const next = { ...prev, ...patch };
			const basic = num(next.basicSalary);
			if (!amountTouched && ("basicSalary" in patch || "leaveDays" in patch)) next.amount = Number.isFinite(basic) && basic >= 0 ? fixed(suggestLeaveSalary(basic, num(next.leaveDays))) : next.amount;
			if (!arrearsTouched && ("basicSalary" in patch || "arrearsDays" in patch)) next.arrearsAmount = Number.isFinite(basic) && basic >= 0 ? fixed(suggestLeaveSalary(basic, num(next.arrearsDays))) : next.arrearsAmount;
			return next;
		});
	};

	const useFormula = () => {
		const basic = num(form.basicSalary);
		setAmountTouched(false);
		setArrearsTouched(false);
		setForm({ ...form, amount: fixed(suggestLeaveSalary(basic, num(form.leaveDays))), arrearsAmount: fixed(suggestLeaveSalary(basic, num(form.arrearsDays))) });
	};

	const basicNum = num(form.basicSalary);
	const liveRate = Number.isFinite(basicNum) && basicNum >= 0 ? dailyRateOf(basicNum) : 0;
	const liveDue = Number.isFinite(num(form.amount) + num(form.arrearsAmount)) ? fromFils(toFils(num(form.amount)) + toFils(num(form.arrearsAmount))) : 0;
	// An edit shows what has really been paid (the payments list); a new record can carry a first payment
	const livePaid = editingRow ? editingRow.paidAmount : Number.isFinite(num(form.paidAmount)) ? num(form.paidAmount) : 0;

	const handleSave = async () => {
		setIsSaving(true);
		try {
			const fd = new FormData();
			if (editingId) {
				fd.append("id", String(editingId));
				fd.append("updatedAt", editingVersion);
			}
			fd.append("userId", String(userId));
			for (const [k, v] of Object.entries(form)) fd.append(k, v);
			const result = await saveLeaveSalaryPayment(fd);
			if (result.success) {
				toast.success(result.message);
				setDialogOpen(false);
				router.refresh();
			} else {
				toast.error(result.message);
			}
		} catch (error) {
			console.error("Action failed:", error);
			toast.error("Something went wrong. Please try again.");
		} finally {
			setIsSaving(false);
		}
	};

	const openPay = (r: LeaveSalaryRow) => {
		setPayRow(r);
		setPayDate(today);
		setPayAmount(fixed(r.outstanding)); // "mark as paid" = the whole rest; type less for a partial payment
		setPayNote("");
	};

	const handleAddPayment = async () => {
		if (!payRow) return;
		setIsPaying(true);
		try {
			const result = await addLeaveSalaryInstalment(payRow.id, num(payAmount), payDate, payNote);
			if (result.success) {
				toast.success(result.message);
				setPayRow(null);
				router.refresh();
			} else {
				toast.error(result.message);
			}
		} catch (error) {
			console.error("Action failed:", error);
			toast.error("Something went wrong. Please try again.");
		} finally {
			setIsPaying(false);
		}
	};

	const handleDeletePayment = async (instalmentId: number) => {
		const result = await deleteLeaveSalaryInstalment(instalmentId);
		if (result.success) {
			toast.success(result.message);
			router.refresh();
		} else {
			toast.error(result.message);
		}
	};

	const handleDelete = async (id: number) => {
		const result = await deleteLeaveSalaryPayment(id);
		if (result.success) {
			toast.success(result.message);
			router.refresh();
		} else {
			toast.error(result.message);
		}
	};

	return (
		<div className='space-y-4'>
			<div className='flex items-center justify-between flex-wrap gap-3'>
				<div>
					<h2 className='text-lg font-semibold flex items-center gap-2'>
						<BadgeDollarSign className='w-5 h-5 text-primary' /> Leave Salary
					</h2>
					<p className='text-sm text-gray-500'>Leave salary owed to and paid to {fullName}, one record per year of leave.</p>
				</div>
				<div className='flex items-center gap-2 flex-wrap'>
					<DownloadPdfButton getPdf={exportLeaveSalaryPdf.bind(null, { userId })} label='PDF' />
					<DownloadPdfButton getPdf={exportLeaveSalaryXlsx.bind(null, { userId })} label='Excel' />
					<Button onClick={openCreate} size='sm'>
						<Plus className='w-4 h-4 mr-1' /> Add Leave Salary
					</Button>
				</div>
			</div>

			<div className='grid grid-cols-2 lg:grid-cols-4 gap-3'>
				<Card className='p-4'>
					<p className='text-xs text-gray-500'>Total due (leave salary + arrears)</p>
					<p className='text-xl font-semibold'>AED {aed(totals.due)}</p>
				</Card>
				<Card className='p-4'>
					<p className='text-xs text-gray-500'>Paid</p>
					<p className='text-xl font-semibold text-green-700'>AED {aed(totals.paid)}</p>
				</Card>
				<Card className={`p-4 ${totals.outstanding > 0 ? "border-amber-300 bg-amber-50/50" : ""}`}>
					<p className='text-xs text-gray-500'>Unpaid / arrears total</p>
					<p className={`text-xl font-bold ${totals.outstanding > 0 ? "text-amber-700" : ""}`}>AED {aed(totals.outstanding)}</p>
					<p className='text-xs text-gray-500'>
						{totals.unpaidRecords} record{totals.unpaidRecords === 1 ? "" : "s"} not fully paid
					</p>
				</Card>
				<Card className='p-4'>
					<p className='text-xs text-gray-500'>Automatic accrual by service ({autoAccrual.isOverridden ? "override" : `${autoAccrual.completedYears} completed yr`})</p>
					<p className='text-xl font-semibold'>AED {aed(autoAccrual.balance)}</p>
					<p className='text-xs text-gray-500'>Reference only (HR Profile tab); not changed by these records.</p>
				</Card>
			</div>

			{rows.length === 0 ? (
				<Card className='p-8 text-center text-gray-500 text-sm'>No leave salary recorded yet.</Card>
			) : (
				<Card className='p-0 overflow-hidden'>
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>Year</TableHead>
								<TableHead className='text-right'>Days</TableHead>
								<TableHead className='text-right'>Daily rate</TableHead>
								<TableHead className='text-right'>Leave salary</TableHead>
								<TableHead className='text-right'>Arrears</TableHead>
								<TableHead className='text-right'>Total due</TableHead>
								<TableHead className='text-right'>Paid</TableHead>
								<TableHead className='text-right'>Unpaid</TableHead>
								<TableHead>Last payment</TableHead>
								<TableHead>Status</TableHead>
								<TableHead></TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{rows.map((r) => (
								<TableRow key={r.id}>
									<TableCell className='font-medium'>{r.entitlementYear}</TableCell>
									<TableCell className='text-right'>{r.leaveDays}</TableCell>
									<TableCell className='text-right'>{aed(r.dailyRate)}</TableCell>
									<TableCell className='text-right'>{aed(r.amount)}</TableCell>
									<TableCell className='text-right'>
										{r.arrearsAmount > 0 || r.arrearsDays > 0 ? (
											<>
												{aed(r.arrearsAmount)}
												<div className='text-xs text-gray-500'>{r.arrearsDays} days</div>
											</>
										) : (
											"-"
										)}
									</TableCell>
									<TableCell className='text-right font-medium'>{aed(r.due)}</TableCell>
									<TableCell className='text-right text-green-700'>{aed(r.paidAmount)}</TableCell>
									<TableCell className={`text-right font-medium ${r.outstanding > 0 ? "text-amber-700" : ""}`}>{aed(r.outstanding)}</TableCell>
									<TableCell className='whitespace-nowrap'>{r.paymentDate ? formatLeaveDate(r.paymentDate) : "-"}</TableCell>
									<TableCell>
										<span className={`text-xs font-medium px-2 py-0.5 rounded-full whitespace-nowrap ${LEAVE_SALARY_STATUS_STYLES[r.status]}`}>{LEAVE_SALARY_STATUS_LABELS[r.status]}</span>
										{r.notes && <div className='text-xs text-gray-500 mt-1 max-w-48 truncate' title={r.notes}>{r.notes}</div>}
									</TableCell>
									<TableCell className='text-right whitespace-nowrap'>
										{outstandingOf(r) > 0 && (
											<Button
												variant='ghost'
												size='sm'
												title='Add a payment (mark as paid)'
												onClick={() => openPay(r)}>
												<CheckCircle2 className='w-3.5 h-3.5 text-green-700' />
											</Button>
										)}
										<Button variant='ghost' size='sm' title='Edit' onClick={() => openEdit(r)}>
											<Pencil className='w-3.5 h-3.5' />
										</Button>
										{r.instalments.length === 0 && (
											<AsyncAlertDialog>
												<AlertDialogTrigger asChild>
													<Button variant='ghost' size='sm' className='text-red-600' title='Delete'>
														<Trash2 className='w-3.5 h-3.5' />
													</Button>
												</AlertDialogTrigger>
												<AlertDialogContent>
													<AlertDialogHeader>
														<AlertDialogTitle>Delete leave salary record?</AlertDialogTitle>
														<AlertDialogDescription>
															{r.entitlementYear}: AED {aed(r.due)} due, nothing paid. This cannot be undone.
														</AlertDialogDescription>
													</AlertDialogHeader>
													<AlertDialogFooter>
														<AlertDialogCancel>Cancel</AlertDialogCancel>
														<AsyncAlertDialogAction onClick={() => handleDelete(r.id)} className='bg-red-600 hover:bg-red-700'>
															Delete
														</AsyncAlertDialogAction>
													</AlertDialogFooter>
												</AlertDialogContent>
											</AsyncAlertDialog>
										)}
									</TableCell>
								</TableRow>
							))}
						</TableBody>
						<TableFooter>
							<TableRow className='font-bold'>
								<TableCell>Total</TableCell>
								<TableCell className='text-right'>{totals.days}</TableCell>
								<TableCell />
								<TableCell className='text-right'>{aed(totals.amount)}</TableCell>
								<TableCell className='text-right'>{aed(totals.arrearsAmount)}</TableCell>
								<TableCell className='text-right'>{aed(totals.due)}</TableCell>
								<TableCell className='text-right text-green-700'>{aed(totals.paid)}</TableCell>
								<TableCell className='text-right text-amber-700'>{aed(totals.outstanding)}</TableCell>
								<TableCell colSpan={3} />
							</TableRow>
						</TableFooter>
					</Table>
				</Card>
			)}

			{payments.length > 0 && (
				<div className='space-y-2'>
					<h3 className='text-sm font-semibold'>Payments</h3>
					<Card className='p-0 overflow-hidden'>
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>Date</TableHead>
									<TableHead>For year</TableHead>
									<TableHead className='text-right'>Amount</TableHead>
									<TableHead>Note</TableHead>
									<TableHead>Recorded by</TableHead>
									<TableHead></TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{payments.map((p) => (
									<TableRow key={p.id}>
										<TableCell className='whitespace-nowrap'>{formatLeaveDate(p.paidOn)}</TableCell>
										<TableCell>{p.year}</TableCell>
										<TableCell className='text-right font-medium text-green-700'>{aed(p.amount)}</TableCell>
										<TableCell className='max-w-56 truncate' title={p.note ?? ""}>{p.note ?? "-"}</TableCell>
										<TableCell className='text-xs text-gray-500'>{p.createdByName ?? "-"}</TableCell>
										<TableCell className='text-right'>
											<AsyncAlertDialog>
												<AlertDialogTrigger asChild>
													<Button variant='ghost' size='sm' className='text-red-600' title='Delete this payment'>
														<Trash2 className='w-3.5 h-3.5' />
													</Button>
												</AlertDialogTrigger>
												<AlertDialogContent>
													<AlertDialogHeader>
														<AlertDialogTitle>Delete this payment?</AlertDialogTitle>
														<AlertDialogDescription>
															AED {aed(p.amount)} dated {formatLeaveDate(p.paidOn)} (leave salary {p.year}). Use this only for a payment recorded by mistake: the record shows that amount as unpaid again, and the Salary Summary of {p.paidOn.slice(0, 7)} no longer includes it. The deletion is written to the activity log.
														</AlertDialogDescription>
													</AlertDialogHeader>
													<AlertDialogFooter>
														<AlertDialogCancel>Cancel</AlertDialogCancel>
														<AsyncAlertDialogAction onClick={() => handleDeletePayment(p.id)} className='bg-red-600 hover:bg-red-700'>
															Delete payment
														</AsyncAlertDialogAction>
													</AlertDialogFooter>
												</AlertDialogContent>
											</AsyncAlertDialog>
										</TableCell>
									</TableRow>
								))}
							</TableBody>
						</Table>
					</Card>
				</div>
			)}

			<p className='text-xs text-gray-500'>
				Leave salary is worked out on the <strong>basic</strong> salary only: basic ÷ 30 × leave days. The amount is a suggestion and can be changed. Status follows what has been paid: nothing paid = accrued, some = partly paid, all = paid.
			</p>

			{/* Add / edit */}
			<Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
				<DialogContent className='max-w-lg max-h-[90vh] overflow-y-auto'>
					<DialogHeader>
						<DialogTitle>{editingId ? "Edit Leave Salary" : "Add Leave Salary"}</DialogTitle>
						<DialogDescription>One record per employee per year of leave. Amounts are in AED.</DialogDescription>
					</DialogHeader>

					<div className='space-y-3 py-2'>
						<div className='grid grid-cols-2 gap-3'>
							<div className='space-y-1'>
								<Label htmlFor='ls-year'>Entitlement year</Label>
								<Input id='ls-year' type='number' min='2000' max={thisYear + 1} value={form.entitlementYear} onChange={(e) => update({ entitlementYear: e.target.value })} disabled={isSaving} />
								<p className='text-xs text-gray-500'>The year of leave the money is for.</p>
							</div>
							<div className='space-y-1'>
								<Label htmlFor='ls-basic'>Basic salary (AED)</Label>
								<Input id='ls-basic' type='number' min='0' step='0.01' value={form.basicSalary} onChange={(e) => update({ basicSalary: e.target.value })} disabled={isSaving} />
								<p className='text-xs text-gray-500'>Daily rate = basic ÷ 30 = AED {aed(liveRate)}</p>
							</div>
						</div>

						<div className='grid grid-cols-2 gap-3'>
							<div className='space-y-1'>
								<Label htmlFor='ls-days'>Leave days covered</Label>
								<Input id='ls-days' type='number' min='0' max='366' step='0.5' value={form.leaveDays} onChange={(e) => update({ leaveDays: e.target.value })} disabled={isSaving} />
							</div>
							<div className='space-y-1'>
								<Label htmlFor='ls-amount'>Leave salary (AED)</Label>
								<Input
									id='ls-amount'
									type='number'
									min='0'
									step='0.01'
									value={form.amount}
									onChange={(e) => {
										setAmountTouched(true);
										setForm({ ...form, amount: e.target.value });
									}}
									disabled={isSaving}
								/>
								<p className='text-xs text-gray-500'>Suggested: basic ÷ 30 × days. You can change it.</p>
							</div>
						</div>

						<div className='rounded-md border bg-gray-50 p-3 space-y-2'>
							<p className='text-sm font-medium'>Arrears from earlier years (settled with this record)</p>
							<div className='grid grid-cols-2 gap-3'>
								<div className='space-y-1'>
									<Label htmlFor='ls-arrears-days'>Arrears days</Label>
									<Input id='ls-arrears-days' type='number' min='0' max='3660' step='0.5' value={form.arrearsDays} onChange={(e) => update({ arrearsDays: e.target.value })} disabled={isSaving} />
								</div>
								<div className='space-y-1'>
									<Label htmlFor='ls-arrears-amount'>Arrears amount (AED)</Label>
									<Input
										id='ls-arrears-amount'
										type='number'
										min='0'
										step='0.01'
										value={form.arrearsAmount}
										onChange={(e) => {
											setArrearsTouched(true);
											setForm({ ...form, arrearsAmount: e.target.value });
										}}
										disabled={isSaving}
									/>
								</div>
							</div>
							<p className='text-xs text-gray-500'>Leave salary still owed from previous years. Enter it here, or add a separate record for that year instead, not both.</p>
						</div>

						<div className='flex items-center justify-between rounded-md bg-blue-50 border border-blue-200 px-3 py-2 text-sm'>
							<span>
								Total due: <strong>AED {aed(liveDue)}</strong>
								{livePaid > 0 && (
									<>
										{" "}
										· Unpaid: <strong>AED {aed(Math.max(0, liveDue - livePaid))}</strong>
									</>
								)}
							</span>
							<Button type='button' variant='ghost' size='sm' onClick={useFormula} disabled={isSaving} title='Recalculate the amounts from basic ÷ 30 × days'>
								<Wand2 className='w-3.5 h-3.5 mr-1' /> Use formula
							</Button>
						</div>

						{editingRow ? (
							<p className='rounded-md border bg-gray-50 px-3 py-2 text-xs text-gray-600'>
								Paid so far: <strong>AED {aed(editingRow.paidAmount)}</strong> in {editingRow.instalments.length} payment{editingRow.instalments.length === 1 ? "" : "s"}. Payments are added and removed one by one in the Payments list below, not here.
							</p>
						) : (
						<div className='grid grid-cols-2 gap-3'>
							<div className='space-y-1'>
								<Label htmlFor='ls-paid'>Paid so far (AED)</Label>
								<Input id='ls-paid' type='number' min='0' step='0.01' value={form.paidAmount} onChange={(e) => setForm({ ...form, paidAmount: e.target.value })} placeholder='0.00' disabled={isSaving} />
							</div>
							<div className='space-y-1'>
								<Label htmlFor='ls-date'>Payment date</Label>
								<Input id='ls-date' type='date' max={today} value={form.paymentDate} onChange={(e) => setForm({ ...form, paymentDate: e.target.value })} disabled={isSaving} />
								<p className='text-xs text-gray-500'>Date of this first payment. Leave both empty while unpaid; further payments are added from the table.</p>
							</div>
						</div>
						)}

						<div className='space-y-1'>
							<Label htmlFor='ls-notes'>Notes</Label>
							<Textarea id='ls-notes' value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} maxLength={500} disabled={isSaving} />
						</div>
					</div>

					<DialogFooter>
						<Button variant='outline' onClick={() => setDialogOpen(false)} disabled={isSaving}>
							Cancel
						</Button>
						<Button onClick={handleSave} disabled={isSaving}>
							{isSaving ? (
								<>
									<Loading />
									Saving...
								</>
							) : editingId ? (
								"Save Changes"
							) : (
								"Add Leave Salary"
							)}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>

			{/* Add a payment (an instalment); with the whole rest typed in this is "mark as paid" */}
			<Dialog open={payRow !== null} onOpenChange={(open) => !open && setPayRow(null)}>
				<DialogContent className='max-w-sm'>
					<DialogHeader>
						<DialogTitle>Add a payment</DialogTitle>
						<DialogDescription>
							{payRow ? `Leave salary ${payRow.entitlementYear}: AED ${aed(payRow.outstanding)} is still unpaid (total due AED ${aed(payRow.due)}). The amount is the whole rest; type less for a partial payment. Each payment keeps its own date.` : ""}
						</DialogDescription>
					</DialogHeader>
					<div className='space-y-3 py-2'>
						<div className='space-y-1'>
							<Label htmlFor='ls-pay-amount'>Amount (AED)</Label>
							<Input id='ls-pay-amount' type='number' min='0' step='0.01' value={payAmount} onChange={(e) => setPayAmount(e.target.value)} disabled={isPaying} />
						</div>
						<div className='space-y-1'>
							<Label htmlFor='ls-pay-date'>Payment date</Label>
							<Input id='ls-pay-date' type='date' max={today} value={payDate} onChange={(e) => setPayDate(e.target.value)} disabled={isPaying} />
						</div>
						<div className='space-y-1'>
							<Label htmlFor='ls-pay-note'>Note (optional)</Label>
							<Input id='ls-pay-note' value={payNote} onChange={(e) => setPayNote(e.target.value)} maxLength={200} disabled={isPaying} />
						</div>
					</div>
					<DialogFooter>
						<Button variant='outline' onClick={() => setPayRow(null)} disabled={isPaying}>
							Cancel
						</Button>
						<Button onClick={handleAddPayment} disabled={isPaying || !payDate || !payAmount}>
							{isPaying ? (
								<>
									<Loading />
									Saving...
								</>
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
