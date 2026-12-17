"use client";

import React from "react";
import { UAE_VAT_RATE, type VatBreakdown, type VatMode, type VatRateChoice } from "@/lib/vat";

const aed = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const selectClass = "h-9 w-full rounded-md border border-input bg-white px-3 text-sm disabled:opacity-50";

/**
 * The two VAT choices next to a cost: "VAT 5%" / "No VAT (0%)" (default 5%), and whether the amount typed
 * already includes VAT. `allowNotRecorded` adds "Not recorded" for old restocks that never had a VAT breakdown
 * (editing them must not invent one).
 */
export function VatFields({
	idPrefix,
	rate,
	mode,
	onRateChange,
	onModeChange,
	allowNotRecorded = false,
	disabled = false,
}: {
	idPrefix: string;
	rate: VatRateChoice;
	mode: VatMode;
	onRateChange: (rate: VatRateChoice) => void;
	onModeChange: (mode: VatMode) => void;
	allowNotRecorded?: boolean;
	disabled?: boolean;
}) {
	return (
		<div className='grid grid-cols-2 gap-3'>
			<div className='space-y-1'>
				<label htmlFor={`${idPrefix}-vat-rate`} className='text-sm font-medium'>
					VAT
				</label>
				<select id={`${idPrefix}-vat-rate`} className={selectClass} value={rate} disabled={disabled} onChange={(e) => onRateChange(e.target.value as VatRateChoice)}>
					<option value='5'>VAT {UAE_VAT_RATE}%</option>
					<option value='0'>No VAT (0%)</option>
					{allowNotRecorded && <option value=''>Not recorded</option>}
				</select>
			</div>
			<div className='space-y-1'>
				<label htmlFor={`${idPrefix}-vat-mode`} className='text-sm font-medium'>
					The amount I enter
				</label>
				<select id={`${idPrefix}-vat-mode`} className={selectClass} value={mode} disabled={disabled || rate === ""} onChange={(e) => onModeChange(e.target.value as VatMode)}>
					<option value='INCL'>includes VAT</option>
					<option value='EXCL'>excludes VAT</option>
				</select>
			</div>
		</div>
	);
}

/** Live Net / VAT / Total for what is typed. `breakdown` null = nothing valid typed yet (or no VAT recorded). */
export function VatSummary({
	breakdown,
	notRecorded = false,
	label = "Total",
	netLabel = "Net (before VAT)",
	notRecordedText = "No VAT breakdown will be saved for this restock: only the total.",
}: {
	breakdown: VatBreakdown | null;
	notRecorded?: boolean;
	label?: string;
	/** Heading of the first figure ("Labour / work value" for private jobs) */
	netLabel?: string;
	notRecordedText?: string;
}) {
	if (notRecorded) {
		return <p className='rounded-md bg-gray-50 border px-3 py-2 text-xs text-gray-600'>{notRecordedText}</p>;
	}
	return (
		<div className='rounded-md bg-gray-50 border px-3 py-2 text-sm grid grid-cols-1 sm:grid-cols-3 gap-2' data-testid='vat-summary'>
			<div>
				<span className='block text-xs text-gray-500'>{netLabel}</span>
				<span className='font-medium' data-testid='vat-net'>{breakdown ? `AED ${aed(breakdown.net)}` : "-"}</span>
			</div>
			<div>
				<span className='block text-xs text-gray-500'>VAT {breakdown ? `${breakdown.rate}%` : ""}</span>
				<span className='font-medium' data-testid='vat-vat'>{breakdown ? `AED ${aed(breakdown.vat)}` : "-"}</span>
			</div>
			<div>
				<span className='block text-xs text-gray-500'>{label} (with VAT)</span>
				<span className='font-semibold' data-testid='vat-total'>{breakdown ? `AED ${aed(breakdown.gross)}` : "-"}</span>
			</div>
		</div>
	);
}
