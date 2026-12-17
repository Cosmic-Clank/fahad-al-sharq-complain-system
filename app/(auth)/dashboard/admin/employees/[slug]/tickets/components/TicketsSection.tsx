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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Loading } from "@/components/ui/loading";
import { Plane, Plus, Pencil, Trash2 } from "lucide-react";
import { toast } from "@/lib/notify";
import { saveAirlineTicket, deleteAirlineTicket } from "../actions";
import { defaultPeriodEnd, formatTicketPeriod, validateTicketPeriod } from "@/lib/hr-ticket-period";

export interface TicketRow {
	id: number;
	year: number;
	periodStartYear: number | null;
	periodEndYear: number | null;
	destination: string;
	value: number | null;
	notes: string | null;
}

const blankForm = () => {
	const y = new Date().getFullYear();
	return { year: String(y), periodStart: String(y), periodEnd: String(defaultPeriodEnd(y)), destination: "", value: "", notes: "" };
};

export default function TicketsSection({ userId, nationality, tickets }: { userId: number; nationality: string | null; tickets: TicketRow[] }) {
	const router = useRouter();
	const [dialogOpen, setDialogOpen] = useState(false);
	const [editingId, setEditingId] = useState<number | null>(null);
	const [form, setForm] = useState(blankForm);
	const [isSaving, setIsSaving] = useState(false);
	// Set while editing a ticket that has no period yet: the year the suggestion is built from
	const [suggestFromYear, setSuggestFromYear] = useState<number | null>(null);

	const openCreate = () => {
		setEditingId(null);
		setSuggestFromYear(null);
		setForm(blankForm());
		setDialogOpen(true);
	};

	const openEdit = (t: TicketRow) => {
		setEditingId(t.id);
		// A ticket recorded before periods existed has none: the fields stay EMPTY and the user must choose the period (nothing is
		// guessed and saved silently). A suggestion from the ticket's own year is shown beside the fields with a button to use it.
		setForm({
			year: String(t.year),
			periodStart: t.periodStartYear === null ? "" : String(t.periodStartYear),
			periodEnd: t.periodEndYear === null ? "" : String(t.periodEndYear),
			destination: t.destination,
			value: t.value === null ? "" : String(t.value),
			notes: t.notes ?? "",
		});
		setSuggestFromYear(t.periodStartYear === null || t.periodEndYear === null ? t.year : null);
		setDialogOpen(true);
	};

	// Typing a start year moves the end year to start + 1 (the usual two-year entitlement) unless the end year was set by hand.
	const setPeriodStart = (value: string) => {
		setForm((f) => {
			const start = Number(f.periodStart);
			// The end year follows while it is empty or still the default (start + 1)
			const endIsDefault = f.periodEnd === "" || (Number.isInteger(start) && f.periodEnd === String(defaultPeriodEnd(start)));
			const next = Number(value);
			return { ...f, periodStart: value, periodEnd: endIsDefault && Number.isInteger(next) && value !== "" ? String(defaultPeriodEnd(next)) : f.periodEnd };
		});
	};

	const handleSave = async () => {
		const periodError = validateTicketPeriod(form.periodStart, form.periodEnd);
		if (periodError) {
			toast.error(periodError);
			return;
		}
		setIsSaving(true);
		try {
			const fd = new FormData();
			if (editingId) fd.append("id", String(editingId));
			fd.append("userId", String(userId));
			fd.append("year", form.year);
			fd.append("periodStartYear", form.periodStart);
			fd.append("periodEndYear", form.periodEnd);
			fd.append("destination", form.destination);
			fd.append("value", form.value);
			fd.append("notes", form.notes);

			const result = await saveAirlineTicket(fd);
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

	const handleDelete = async (id: number) => {
		const result = await deleteAirlineTicket(id);
		if (result.success) {
			toast.success(result.message);
			router.refresh();
		} else {
			toast.error(result.message);
		}
	};

	return (
		<div className='space-y-4'>
			<div className='flex items-center justify-between'>
				<div>
					<h2 className='text-lg font-semibold flex items-center gap-2'>
						<Plane className='w-5 h-5 text-primary' /> Airline Tickets
					</h2>
					<p className='text-sm text-gray-500'>
						Nationality: <span className='font-medium text-gray-700'>{nationality || "not set, add it in the HR Profile tab"}</span>
					</p>
				</div>
				<Button onClick={openCreate} size='sm'>
					<Plus className='w-4 h-4 mr-1' /> Add Ticket
				</Button>
			</div>

			{tickets.length === 0 ? (
				<Card className='p-8 text-center text-gray-500 text-sm'>No tickets recorded yet.</Card>
			) : (
				<Card className='p-0 overflow-hidden'>
					<Table>
						<TableHeader>
							<TableRow>
								<TableHead>Period</TableHead>
								<TableHead>Year</TableHead>
								<TableHead>Destination</TableHead>
								<TableHead>Value</TableHead>
								<TableHead>Notes</TableHead>
								<TableHead></TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{tickets.map((t) => (
								<TableRow key={t.id}>
									<TableCell className='font-medium whitespace-nowrap' translate='no'>
										{formatTicketPeriod(t.periodStartYear, t.periodEndYear)}
									</TableCell>
									<TableCell>{t.year}</TableCell>
									<TableCell>{t.destination}</TableCell>
									<TableCell>{t.value !== null ? `AED ${t.value.toFixed(2)}` : "-"}</TableCell>
									<TableCell className='text-sm text-gray-600'>{t.notes ?? "-"}</TableCell>
									<TableCell className='text-right'>
										<Button variant='ghost' size='sm' onClick={() => openEdit(t)}>
											<Pencil className='w-3.5 h-3.5' />
										</Button>
										<AsyncAlertDialog>
											<AlertDialogTrigger asChild>
												<Button variant='ghost' size='sm' className='text-red-600'>
													<Trash2 className='w-3.5 h-3.5' />
												</Button>
											</AlertDialogTrigger>
											<AlertDialogContent>
												<AlertDialogHeader>
													<AlertDialogTitle>Delete ticket?</AlertDialogTitle>
													<AlertDialogDescription>
														{t.year} → {t.destination} (period {formatTicketPeriod(t.periodStartYear, t.periodEndYear)}). This cannot be undone.
													</AlertDialogDescription>
												</AlertDialogHeader>
												<AlertDialogFooter>
													<AlertDialogCancel>Cancel</AlertDialogCancel>
													<AsyncAlertDialogAction onClick={() => handleDelete(t.id)} className='bg-red-600 hover:bg-red-700'>
														Delete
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
			)}

			<Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
				<DialogContent className='max-w-md'>
					<DialogHeader>
						<DialogTitle>{editingId ? "Edit Ticket" : "Add Ticket"}</DialogTitle>
						<DialogDescription>Record an airline ticket entitlement or purchase for this employee.</DialogDescription>
					</DialogHeader>

					<div className='space-y-3 py-2'>
						<div className='space-y-1'>
							<Label>
								Ticket period (payment years) <span className='text-red-500'>*</span>
							</Label>
							<div className='flex items-center gap-2' translate='no'>
								<Input aria-label='Period start year' type='number' min='2000' max='2100' value={form.periodStart} onChange={(e) => setPeriodStart(e.target.value)} disabled={isSaving} />
								<span className='text-gray-500'>-</span>
								<Input aria-label='Period end year' type='number' min='2000' max='2105' value={form.periodEnd} onChange={(e) => setForm({ ...form, periodEnd: e.target.value })} disabled={isSaving} />
							</div>
							{suggestFromYear !== null && (
								<div className='flex items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900'>
									<span>
										This ticket was recorded before periods existed, so it has none yet. Choose the period before saving
										<span translate='no'> (suggestion from its year: {formatTicketPeriod(suggestFromYear, defaultPeriodEnd(suggestFromYear))})</span>.
									</span>
									<Button type='button' size='sm' variant='outline' disabled={isSaving} onClick={() => setForm((f) => ({ ...f, periodStart: String(suggestFromYear), periodEnd: String(defaultPeriodEnd(suggestFromYear)) }))}>
										Use suggestion
									</Button>
								</div>
							)}
							<p className='text-xs text-gray-500'>The years the ticket entitlement covers, e.g. 2026-2027. The end year follows the start year (start + 1) until you change it.</p>
						</div>
						<div className='grid grid-cols-2 gap-3'>
							<div className='space-y-1'>
								<Label htmlFor='ticket-year'>Year</Label>
								<Input id='ticket-year' type='number' min='2000' max='2100' value={form.year} onChange={(e) => setForm({ ...form, year: e.target.value })} disabled={isSaving} />
							</div>
							<div className='space-y-1'>
								<Label htmlFor='ticket-value'>Value (AED)</Label>
								<Input id='ticket-value' type='number' min='0' step='0.01' value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} disabled={isSaving} />
							</div>
						</div>
						<div className='space-y-1'>
							<Label htmlFor='ticket-destination'>
								Destination <span className='text-red-500'>*</span>
							</Label>
							<Input id='ticket-destination' value={form.destination} onChange={(e) => setForm({ ...form, destination: e.target.value })} placeholder='e.g. Karachi (PKR)' disabled={isSaving} />
						</div>
						<div className='space-y-1'>
							<Label htmlFor='ticket-notes'>Notes</Label>
							<Textarea id='ticket-notes' value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} disabled={isSaving} />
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
								"Add Ticket"
							)}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
}
