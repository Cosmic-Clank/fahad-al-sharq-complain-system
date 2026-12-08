"use client";

import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { PERIOD_MODES, PERIOD_MODE_LABELS, type PeriodMode } from "@/lib/technician-report";

export interface ReportFormValues {
	tech: string;
	mode: PeriodMode;
	date: string;
	month: string;
	from: string;
	to: string;
	year: string;
}

const field = "block h-9 rounded-md border border-input bg-white px-3 text-sm";

/** Picks a technician and a period; submits as a plain GET so the report is a shareable URL. */
export default function TechnicianReportForm({ technicians, initial, years }: { technicians: { id: number; fullName: string }[]; initial: ReportFormValues; years: number[] }) {
	const [mode, setMode] = useState<PeriodMode>(initial.mode);

	return (
		<form method='get' className='flex items-end gap-3 flex-wrap'>
			<label className='text-sm space-y-1 block'>
				<span className='text-gray-600'>Technician</span>
				<select name='tech' defaultValue={initial.tech} required className={`${field} min-w-56`} translate='no'>
					<option value='' disabled>
						Choose a technician…
					</option>
					{technicians.map((t) => (
						<option key={t.id} value={t.id}>
							{t.fullName}
						</option>
					))}
				</select>
			</label>
			<label className='text-sm space-y-1 block'>
				<span className='text-gray-600'>Period</span>
				<select name='mode' value={mode} onChange={(e) => setMode(e.target.value as PeriodMode)} className={field}>
					{PERIOD_MODES.map((m) => (
						<option key={m} value={m}>
							{PERIOD_MODE_LABELS[m]}
						</option>
					))}
				</select>
			</label>
			{(mode === "DAY" || mode === "WEEK") && (
				<label className='text-sm space-y-1 block'>
					<span className='text-gray-600'>{mode === "DAY" ? "Date" : "Any date in the week"}</span>
					<input type='date' name='date' defaultValue={initial.date} required className={field} />
				</label>
			)}
			{mode === "MONTH" && (
				<label className='text-sm space-y-1 block'>
					<span className='text-gray-600'>Month</span>
					<input type='month' name='month' defaultValue={initial.month} required className={field} />
				</label>
			)}
			{mode === "CUSTOM" && (
				<>
					<label className='text-sm space-y-1 block'>
						<span className='text-gray-600'>From</span>
						<input type='date' name='from' defaultValue={initial.from} required className={field} />
					</label>
					<label className='text-sm space-y-1 block'>
						<span className='text-gray-600'>To</span>
						<input type='date' name='to' defaultValue={initial.to} required className={field} />
					</label>
				</>
			)}
			{mode === "YEAR" && (
				<label className='text-sm space-y-1 block'>
					<span className='text-gray-600'>Year</span>
					<select name='year' defaultValue={initial.year} className={field}>
						{years.map((y) => (
							<option key={y} value={y}>
								{y}
							</option>
						))}
					</select>
				</label>
			)}
			<Button type='submit' size='sm'>
				Show report
			</Button>
		</form>
	);
}
