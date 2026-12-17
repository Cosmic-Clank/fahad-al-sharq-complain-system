"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Banknote } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Loading } from "@/components/ui/loading";
import { toast } from "@/lib/notify";
import { computeVat, costAsEntered, rateChoiceOf, type VatMode, type VatRateChoice } from "@/lib/vat";
import { chargeBreakdown } from "@/lib/private-charge";
import { setComplaintCharge } from "./complaint-charge-actions";
import { VatFields, VatSummary } from "./VatFields";

export interface ComplaintCharge {
	/** The VAT-inclusive total charged (what it always was) */
	amount: number | null;
	/** 5 / 0, or null for a charge recorded before VAT was added (no breakdown) */
	vatRate: number | null;
	vatAmount: number | null;
	/** Dubai date-time text */
	at: string | null;
	by: string | null;
}

const aed = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Admin-only box on a private complaint: what the customer was charged as labour + VAT = total (feeds the Earnings report). */
export default function ComplaintChargeCard(props: { complaintId: number; charge: ComplaintCharge }) {
	// Remount when the saved charge changes, so the form starts from what was saved (typed mode/VAT choices reset)
	const c = props.charge;
	return <ChargeForm key={`${c.amount}|${c.vatRate}|${c.vatAmount}|${c.at}`} {...props} />;
}

function ChargeForm({ complaintId, charge }: { complaintId: number; charge: ComplaintCharge }) {
	const router = useRouter();
	const saved = chargeBreakdown(charge.amount, charge.vatRate, charge.vatAmount);
	// A charge recorded before VAT existed has no breakdown: it opens as "Not recorded" so a plain edit never invents one.
	const noBreakdown = charge.amount !== null && saved === null;
	const initialRate: VatRateChoice = charge.amount === null ? "5" : rateChoiceOf(charge.vatRate);
	const initialValue = costAsEntered(charge.amount);

	const [value, setValue] = useState(initialValue);
	const [rate, setRate] = useState<VatRateChoice>(initialRate);
	const [mode, setMode] = useState<VatMode>("INCL");
	const [isSaving, setIsSaving] = useState(false);

	const changed = value.trim() !== initialValue || rate !== initialRate || mode !== "INCL";

	const typed = Number(value);
	const valid = value.trim() !== "" && Number.isFinite(typed) && typed >= 0;
	const preview = valid && rate !== "" ? computeVat(typed, mode, Number(rate)) : null;

	const save = async (amount: number | null) => {
		setIsSaving(true);
		try {
			const result = await setComplaintCharge(complaintId, amount, rate === "" ? null : rate, mode);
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
			setIsSaving(false);
		}
	};

	const onSave = () => {
		if (!valid) {
			toast.error("Enter the amount charged in AED.");
			return;
		}
		save(typed);
	};

	return (
		<div className='p-5 border-b border-gray-100 bg-emerald-50/60'>
			<div className='flex items-center gap-2 mb-2'>
				<Banknote className='w-4 h-4 text-emerald-700' />
				<h4 className='text-sm font-semibold text-gray-800'>Amount charged to customer</h4>
			</div>
			<div className='max-w-xl space-y-3'>
				<div className='flex flex-wrap items-center gap-2'>
					<div className='relative'>
						<span className='absolute left-3 top-1/2 -translate-y-1/2 text-xs text-gray-500'>AED</span>
						<Input
							type='number'
							inputMode='decimal'
							min='0'
							step='0.01'
							value={value}
							onChange={(e) => setValue(e.target.value)}
							onKeyDown={(e) => {
								if (e.key === "Enter" && changed) onSave();
							}}
							placeholder='0.00'
							className='w-40 pl-11 bg-white'
							disabled={isSaving}
							aria-label='Amount in AED'
						/>
					</div>
					<Button size='sm' onClick={onSave} disabled={isSaving || !changed}>
						{isSaving ? <Loading /> : "Save"}
					</Button>
					{charge.amount !== null && (
						<Button size='sm' variant='ghost' className='text-gray-500' onClick={() => save(null)} disabled={isSaving}>
							Clear
						</Button>
					)}
				</div>
				<VatFields idPrefix={`charge-${complaintId}`} rate={rate} mode={mode} onRateChange={setRate} onModeChange={setMode} allowNotRecorded={noBreakdown} disabled={isSaving} />
				<VatSummary breakdown={preview} notRecorded={rate === ""} netLabel='Labour / work value' notRecordedText='No VAT breakdown will be saved for this job: only the total.' />
			</div>
			<p className='text-xs text-gray-500 mt-2'>
				{charge.amount !== null && charge.at
					? `Recorded by ${charge.by ?? "admin"} on ${charge.at}. Shown in Private Complaints → Earnings.`
					: "Not recorded yet. Only admins can see this."}
			</p>
			{charge.amount !== null && (
				<p className='text-xs text-gray-700 mt-1' data-testid='charge-saved'>
					{saved
						? `Saved: labour AED ${aed(saved.net)} + VAT ${saved.rate}% AED ${aed(saved.vat)} = total AED ${aed(saved.gross)}`
						: `Saved: total AED ${aed(charge.amount)} (recorded before VAT was added, so no labour / VAT split)`}
				</p>
			)}
		</div>
	);
}
