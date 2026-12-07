"use server";

import { z } from "zod";
import prismaClient from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/authz";
import { logActivity } from "@/lib/activity-log";
import { priceAmount, vatModeField, vatRateOptionalField, VAT_MESSAGES } from "@/lib/vat";
import { chargeText } from "@/lib/private-charge";

/** Largest charge accepted for one job (guards against typos like extra zeros). */
const MAX_CHARGE = 1_000_000;

const chargeSchema = z.object({
	complaintId: z.number({ invalid_type_error: "Complaint not found." }).int("Complaint not found.").positive("Complaint not found."),
	// null clears the amount. The amount is what the admin typed: with or without VAT, as `vatMode` says.
	amount: z.number({ invalid_type_error: "Enter the amount charged in AED." }).finite("Enter the amount charged in AED.").min(0, "The amount can't be negative.").max(MAX_CHARGE, "That amount looks too high. Please check it.").nullable(),
	// 5 or 0; empty = "not recorded" (only allowed for a charge that never had a VAT breakdown)
	vatRate: vatRateOptionalField,
	vatMode: z.preprocess((v) => (v === "" || v === null ? undefined : v), vatModeField.optional()),
});

/**
 * Admin records (or clears) what the customer was charged for a private job.
 * The amount typed can include or exclude VAT (`vatMode`); the server recalculates labour / VAT / total from it
 * (`lib/vat.ts`) and stores the VAT-inclusive total in `chargedAmount` next to `chargedVatRate` + `chargedVatAmount`.
 */
export async function setComplaintCharge(complaintId: number, amount: number | null, vatRate?: string | number | null, vatMode?: string | null): Promise<{ success: boolean; message: string }> {
	const admin = await requireRole(["ADMIN"]);
	if (!admin) return { success: false, message: "Only admins can record charges." };

	const parsed = chargeSchema.safeParse({ complaintId, amount, vatRate, vatMode });
	if (!parsed.success) return { success: false, message: parsed.error.errors[0].message };
	const d = parsed.data;

	const complaint = await prismaClient.complaint.findUnique({
		where: { id: d.complaintId },
		select: { id: true, isPrivate: true, chargedAmount: true, chargedVatRate: true, chargedVatAmount: true },
	});
	if (!complaint) return { success: false, message: "Complaint not found." };
	if (!complaint.isPrivate) return { success: false, message: "Charges are only recorded on private complaints." };

	let data: { chargedAmount: number | null; chargedVatRate: number | null; chargedVatAmount: number | null; chargedAt: Date | null; chargedByName: string | null };
	let newText = "none";
	if (d.amount === null) {
		data = { chargedAmount: null, chargedVatRate: null, chargedVatAmount: null, chargedAt: null, chargedByName: null };
	} else {
		// "Not recorded" is only for an old charge that has no VAT breakdown, so a plain edit never invents one.
		const mayLeaveVatUnrecorded = complaint.chargedAmount !== null && complaint.chargedVatRate === null;
		if (d.vatRate === undefined && !mayLeaveVatUnrecorded) return { success: false, message: VAT_MESSAGES.rateRequired };
		if (d.vatRate !== undefined && d.vatMode === undefined) return { success: false, message: VAT_MESSAGES.modeInvalid };
		const priced = priceAmount(d.amount, d.vatMode ?? "INCL", d.vatRate);
		data = { chargedAmount: priced.cost, chargedVatRate: priced.vatRate, chargedVatAmount: priced.vatAmount, chargedAt: new Date(), chargedByName: admin.name };
		newText = chargeText(priced.cost, priced.vatRate, priced.vatAmount);
	}

	await prismaClient.complaint.update({ where: { id: d.complaintId }, data });

	const was = chargeText(complaint.chargedAmount, complaint.chargedVatRate, complaint.chargedVatAmount);
	await logActivity({
		actorId: admin.id,
		action: d.amount === null ? "COMPLAINT_CHARGE_CLEAR" : "COMPLAINT_CHARGE_SET",
		entityType: "Complaint",
		entityId: d.complaintId,
		details:
			d.amount === null
				? `${admin.name} cleared the charge on private complaint #${d.complaintId} (was ${was})`
				: `${admin.name} recorded a charge on private complaint #${d.complaintId}: ${was} -> ${newText}`,
	});

	revalidatePath(`/dashboard/admin/complaint/${d.complaintId}`);
	revalidatePath("/dashboard/admin/private-earnings");
	return { success: true, message: d.amount === null ? "Charge cleared." : "Charge saved." };
}
