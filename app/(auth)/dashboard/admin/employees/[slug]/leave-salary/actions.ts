"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { HR_STAFF_ROLES } from "@/lib/hr-roles";
import prismaClient from "@/lib/prisma";
import { logActivity } from "@/lib/activity-log";
import { requireHrAccess } from "@/lib/authz";
import { currentMonthDubai, todayYmdDubai } from "@/lib/hr-dates";
import {
	dailyRateOf,
	describeLeaveSalaryChange,
	fromFils,
	LEAVE_SALARY_MESSAGES,
	MAX_INSTALMENT_NOTE,
	summariseInstalments,
	toFils,
	totalDueOf,
	validateInstalment,
	validateLeaveSalaryValues,
	type LeaveSalaryValues,
} from "@/lib/hr-leave-salary";

type Result = { success: boolean; message: string };

// FormData values arrive as strings; "" means "not entered" (0 for amounts and days).
const number = z.preprocess((v) => (v === "" || v === null || v === undefined ? 0 : Number(v)), z.number({ invalid_type_error: "Amounts and days must be numbers." }).finite("Amounts and days must be numbers."));

const schema = z.object({
	id: z.preprocess((v) => (v === "" || v === null ? undefined : v), z.coerce.number().int().positive().optional()),
	userId: z.coerce.number().int().positive(),
	entitlementYear: z.coerce.number({ invalid_type_error: LEAVE_SALARY_MESSAGES.year }).int(LEAVE_SALARY_MESSAGES.year),
	leaveDays: number,
	basicSalary: number,
	amount: number,
	arrearsDays: number,
	arrearsAmount: number,
	paidAmount: number,
	paymentDate: z.preprocess((v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null), z.string().nullable()),
	notes: z.string().max(500, LEAVE_SALARY_MESSAGES.notes).optional().or(z.literal("")),
});

const thisYearDubai = () => Number(currentMonthDubai().slice(0, 4));

function revalidateAll(userId: number) {
	for (const base of ["admin", "hr_manager"]) {
		revalidatePath(`/dashboard/${base}/employees/${userId}/leave-salary`);
		revalidatePath(`/dashboard/${base}/hr/leave-salary`);
		revalidatePath(`/dashboard/${base}/leave-salary`);
		revalidatePath(`/dashboard/${base}/hr/salary-summary`);
		revalidatePath(`/dashboard/${base}/salary-summary`);
	}
}

const valuesOf = (r: { entitlementYear: number; leaveDays: number; basicSalary: number; amount: number; arrearsDays: number; arrearsAmount: number; paidAmount: number; paymentDate: string | null }): LeaveSalaryValues => ({
	entitlementYear: r.entitlementYear,
	leaveDays: r.leaveDays,
	basicSalary: r.basicSalary,
	amount: r.amount,
	arrearsDays: r.arrearsDays,
	arrearsAmount: r.arrearsAmount,
	paidAmount: r.paidAmount,
	paymentDate: r.paymentDate,
});

const duplicateYear = (year: number) => `A leave-salary record for ${year} already exists for this employee. Edit it instead.`;
const CHANGED = LEAVE_SALARY_MESSAGES.changedByOthers;
const NOT_FOUND = "Leave salary record not found.";
const FAILED = "Failed to save leave salary. Please try again.";

type Tx = Parameters<Parameters<typeof prismaClient.$transaction>[0]>[0];

/** Serialises everything that changes one record (edit, add / delete a payment): a second request waits for the first to commit. */
const lockRecord = (tx: Tx, id: number) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('leave-salary'), ${id}::int)`;

/**
 * Brings the cache on the record (paidAmount = sum of its instalments, paymentDate = the latest instalment's date) in step with the
 * instalments, which are the source of truth. Call inside the transaction that changed them. Returns the new figures.
 */
async function syncPaidCache(tx: Tx, id: number): Promise<{ paidFils: number; lastDate: string | null }> {
	const instalments = await tx.leaveSalaryInstalment.findMany({ where: { paymentId: id }, select: { amount: true, paidOn: true } });
	const { paidFils, lastDate } = summariseInstalments(instalments);
	await tx.leaveSalaryPayment.update({ where: { id }, data: { paidAmount: fromFils(paidFils), paymentDate: paidFils > 0 ? lastDate : null } });
	return { paidFils, lastDate: paidFils > 0 ? lastDate : null };
}

/** The version a form was opened with (ISO timestamp), or null when missing / not a date. */
function parseVersion(v: FormDataEntryValue | null): Date | null {
	if (typeof v !== "string" || !v) return null;
	const d = new Date(v);
	return Number.isNaN(d.getTime()) ? null : d;
}

type SaveOutcome = { ok: true; recordId: number; details: string } | { ok: false; message: string };

/**
 * Create (no id) or edit (id) the leave-salary record of one employee for one entitlement year.
 * Creating may carry a first payment ("paid so far" + date), which becomes the record's first instalment. Editing never touches the
 * payments (add or delete those one by one); an edit must carry the `updatedAt` the form was opened with and is refused if the record
 * changed since (someone edited it, or a payment was added or removed).
 */
export async function saveLeaveSalaryPayment(formData: FormData): Promise<Result> {
	const actor = await requireHrAccess();
	if (!actor) return { success: false, message: "Only HR can manage leave salary." };

	const parsed = schema.safeParse({
		id: formData.get("id") ?? "",
		userId: formData.get("userId"),
		entitlementYear: formData.get("entitlementYear"),
		leaveDays: formData.get("leaveDays") ?? "",
		basicSalary: formData.get("basicSalary") ?? "",
		amount: formData.get("amount") ?? "",
		arrearsDays: formData.get("arrearsDays") ?? "",
		arrearsAmount: formData.get("arrearsAmount") ?? "",
		paidAmount: formData.get("paidAmount") ?? "",
		paymentDate: formData.get("paymentDate") ?? "",
		notes: formData.get("notes") ?? "",
	});
	if (!parsed.success) return { success: false, message: `Validation error: ${parsed.error.errors.map((e) => e.message).join("; ")}` };
	const d = parsed.data;

	const today = todayYmdDubai();
	const values: LeaveSalaryValues = {
		entitlementYear: d.entitlementYear,
		leaveDays: d.leaveDays,
		basicSalary: d.basicSalary,
		amount: d.amount,
		arrearsDays: d.arrearsDays,
		arrearsAmount: d.arrearsAmount,
		// An edit leaves the payments alone: whatever the form says here is ignored (the record's own paid figure is checked below)
		paidAmount: d.id ? 0 : d.paidAmount,
		paymentDate: d.id ? null : d.paymentDate,
	};
	const problem = validateLeaveSalaryValues(values, thisYearDubai(), today);
	if (problem) return { success: false, message: problem };
	const notes = d.notes ? d.notes.trim() || null : null;

	const sentVersion = d.id ? parseVersion(formData.get("updatedAt")) : null;
	if (d.id && !sentVersion) return { success: false, message: CHANGED };

	const employee = await prismaClient.user.findFirst({ where: { id: d.userId, role: { in: HR_STAFF_ROLES } }, select: { fullName: true } });
	if (!employee) return { success: false, message: "Employee not found." };

	const data = {
		entitlementYear: values.entitlementYear,
		leaveDays: values.leaveDays,
		basicSalary: values.basicSalary,
		amount: values.amount,
		arrearsDays: values.arrearsDays,
		arrearsAmount: values.arrearsAmount,
		dailyRate: dailyRateOf(values.basicSalary),
		notes,
	};

	try {
		const outcome: SaveOutcome = await prismaClient.$transaction(async (tx): Promise<SaveOutcome> => {
			if (d.id) {
				await lockRecord(tx, d.id);
				const existing = await tx.leaveSalaryPayment.findUnique({ where: { id: d.id }, include: { instalments: { select: { amount: true, paidOn: true } } } });
				if (!existing || existing.userId !== d.userId) return { ok: false, message: NOT_FOUND };
				// The row must still be the one the form was opened with
				if (existing.updatedAt.getTime() !== sentVersion!.getTime()) return { ok: false, message: CHANGED };
				// Lowering the amount below what has been paid is refused
				const { paidFils, lastDate } = summariseInstalments(existing.instalments);
				if (paidFils > toFils(values.amount) + toFils(values.arrearsAmount)) return { ok: false, message: LEAVE_SALARY_MESSAGES.paidOverDue };
				if (existing.entitlementYear !== values.entitlementYear) {
					const clash = await tx.leaveSalaryPayment.findUnique({ where: { userId_entitlementYear: { userId: d.userId, entitlementYear: values.entitlementYear } }, select: { id: true } });
					if (clash) return { ok: false, message: duplicateYear(values.entitlementYear) };
				}
				const updated = await tx.leaveSalaryPayment.updateMany({ where: { id: d.id, updatedAt: existing.updatedAt }, data });
				if (updated.count === 0) return { ok: false, message: CHANGED };
				const before = valuesOf({ ...existing, paidAmount: fromFils(paidFils), paymentDate: lastDate });
				const after = { ...values, paidAmount: fromFils(paidFils), paymentDate: lastDate };
				return { ok: true, recordId: d.id, details: `${actor.name} updated leave salary ${existing.entitlementYear} of ${employee.fullName}: ${describeLeaveSalaryChange({ ...before, notes: existing.notes }, { ...after, notes })}` };
			}
			const clash = await tx.leaveSalaryPayment.findUnique({ where: { userId_entitlementYear: { userId: d.userId, entitlementYear: values.entitlementYear } }, select: { id: true } });
			if (clash) return { ok: false, message: duplicateYear(values.entitlementYear) };
			const hasPayment = toFils(d.paidAmount) > 0;
			const created = await tx.leaveSalaryPayment.create({
				data: {
					userId: d.userId,
					...data,
					paidAmount: hasPayment ? d.paidAmount : 0,
					paymentDate: hasPayment ? d.paymentDate : null,
					...(hasPayment ? { instalments: { create: { amount: d.paidAmount, paidOn: d.paymentDate!, note: null, createdById: actor.id, createdByName: actor.name } } } : {}),
				},
			});
			const full: LeaveSalaryValues = { ...values, paidAmount: hasPayment ? d.paidAmount : 0, paymentDate: hasPayment ? d.paymentDate : null };
			return {
				ok: true,
				recordId: created.id,
				details: `${actor.name} added leave salary ${values.entitlementYear} for ${employee.fullName}: ${values.leaveDays} days, amount ${values.amount.toFixed(2)}, arrears ${values.arrearsAmount.toFixed(2)} (${values.arrearsDays} days), due ${totalDueOf(values).toFixed(2)}, paid ${full.paidAmount.toFixed(2)}${full.paymentDate ? ` on ${full.paymentDate}` : ""}`,
			};
		});
		if (!outcome.ok) return { success: false, message: outcome.message };

		await logActivity({ actorId: actor.id, targetUserId: d.userId, action: d.id ? "LEAVE_SALARY_UPDATE" : "LEAVE_SALARY_CREATE", entityType: "LeaveSalaryPayment", entityId: outcome.recordId, details: outcome.details });
		revalidateAll(d.userId);
		return { success: true, message: d.id ? "Leave salary record updated." : "Leave salary record added." };
	} catch (error) {
		if (typeof error === "object" && error && "code" in error && error.code === "P2002") return { success: false, message: duplicateYear(values.entitlementYear) };
		console.error("Error saving leave salary:", error);
		return { success: false, message: FAILED };
	}
}

/**
 * Records one payment (an instalment) on a leave-salary record: any amount up to what is still unpaid, on any real Dubai date that is
 * not in the future (instalments are independent, so a backdated one only affects its own month). "Mark as paid" = pay the whole rest.
 */
export async function addLeaveSalaryInstalment(id: number, amount: number, paidOn: string, note?: string): Promise<Result> {
	const actor = await requireHrAccess();
	if (!actor) return { success: false, message: "Only HR can manage leave salary." };
	if (!Number.isInteger(id) || id <= 0) return { success: false, message: NOT_FOUND };
	const amountNum = typeof amount === "number" ? amount : Number(amount);
	const date = typeof paidOn === "string" ? paidOn.trim() : "";
	const noteText = typeof note === "string" ? note.trim() : "";
	if (noteText.length > MAX_INSTALMENT_NOTE) return { success: false, message: LEAVE_SALARY_MESSAGES.instalmentNote };
	// Shape of the numbers first (the cap against what is unpaid needs the record, below)
	const shape = validateInstalment(amountNum, date, todayYmdDubai(), Number.MAX_SAFE_INTEGER);
	if (shape) return { success: false, message: shape };

	try {
		const outcome = await prismaClient.$transaction(async (tx) => {
			await lockRecord(tx, id);
			const existing = await tx.leaveSalaryPayment.findUnique({ where: { id }, include: { user: { select: { fullName: true } }, instalments: { select: { amount: true, paidOn: true } } } });
			if (!existing) return { ok: false as const, message: NOT_FOUND };
			const dueFils = toFils(existing.amount) + toFils(existing.arrearsAmount);
			const before = summariseInstalments(existing.instalments).paidFils;
			const problem = validateInstalment(amountNum, date, todayYmdDubai(), dueFils - before);
			if (problem) return { ok: false as const, message: problem };
			await tx.leaveSalaryInstalment.create({ data: { paymentId: id, amount: amountNum, paidOn: date, note: noteText || null, createdById: actor.id, createdByName: actor.name } });
			const after = await syncPaidCache(tx, id);
			return { ok: true as const, existing, dueFils, before, after };
		});
		if (!outcome.ok) return { success: false, message: outcome.message };

		const { existing, dueFils, before, after } = outcome;
		await logActivity({
			actorId: actor.id,
			targetUserId: existing.userId,
			action: "LEAVE_SALARY_PAID",
			entityType: "LeaveSalaryPayment",
			entityId: id,
			details: `${actor.name} recorded a leave salary payment of ${amountNum.toFixed(2)} on ${date} for ${existing.entitlementYear} of ${existing.user.fullName}: paid ${fromFils(before).toFixed(2)} -> ${fromFils(after.paidFils).toFixed(2)} of ${fromFils(dueFils).toFixed(2)}${noteText ? ` (${noteText})` : ""}`,
		});
		revalidateAll(existing.userId);
		return { success: true, message: after.paidFils >= dueFils ? "Payment recorded. The record is now paid in full." : "Payment recorded." };
	} catch (error) {
		console.error("Error recording leave salary payment:", error);
		return { success: false, message: FAILED };
	}
}

/** Removes one mistaken payment; the record's paid figure, status and the Salary Summary month it was in follow. */
export async function deleteLeaveSalaryInstalment(instalmentId: number): Promise<Result> {
	const actor = await requireHrAccess();
	if (!actor) return { success: false, message: "Only HR can manage leave salary." };
	if (!Number.isInteger(instalmentId) || instalmentId <= 0) return { success: false, message: LEAVE_SALARY_MESSAGES.instalmentNotFound };

	try {
		const found = await prismaClient.leaveSalaryInstalment.findUnique({ where: { id: instalmentId }, select: { paymentId: true } });
		if (!found) return { success: false, message: LEAVE_SALARY_MESSAGES.instalmentNotFound };
		const paymentId = found.paymentId;

		const outcome = await prismaClient.$transaction(async (tx) => {
			await lockRecord(tx, paymentId);
			const row = await tx.leaveSalaryInstalment.findUnique({ where: { id: instalmentId }, include: { payment: { include: { user: { select: { fullName: true } } } } } });
			if (!row) return { ok: false as const, message: LEAVE_SALARY_MESSAGES.instalmentNotFound };
			await tx.leaveSalaryInstalment.delete({ where: { id: instalmentId } });
			const after = await syncPaidCache(tx, paymentId);
			return { ok: true as const, row, after };
		});
		if (!outcome.ok) return { success: false, message: outcome.message };

		const { row, after } = outcome;
		await logActivity({
			actorId: actor.id,
			targetUserId: row.payment.userId,
			action: "LEAVE_SALARY_PAYMENT_DELETE",
			entityType: "LeaveSalaryPayment",
			entityId: paymentId,
			details: `${actor.name} deleted a leave salary payment of ${row.amount.toFixed(2)} dated ${row.paidOn} from ${row.payment.entitlementYear} of ${row.payment.user.fullName}; paid now ${fromFils(after.paidFils).toFixed(2)}`,
		});
		revalidateAll(row.payment.userId);
		return { success: true, message: "Payment deleted." };
	} catch (error) {
		console.error("Error deleting leave salary payment:", error);
		return { success: false, message: "Failed to delete leave salary. Please try again." };
	}
}

/** Deletes a record that has nothing paid on it (a paid record is a financial record: remove its payments first, or correct it by editing). */
export async function deleteLeaveSalaryPayment(id: number): Promise<Result> {
	const actor = await requireHrAccess();
	if (!actor) return { success: false, message: "Only HR can manage leave salary." };
	if (!Number.isInteger(id) || id <= 0) return { success: false, message: NOT_FOUND };

	try {
		const outcome = await prismaClient.$transaction(async (tx) => {
			await lockRecord(tx, id);
			const existing = await tx.leaveSalaryPayment.findUnique({ where: { id }, include: { user: { select: { fullName: true } }, _count: { select: { instalments: true } } } });
			if (!existing) return { ok: false as const, message: NOT_FOUND };
			if (existing._count.instalments > 0 || existing.paidAmount > 0 || existing.paymentDate) return { ok: false as const, message: "Only a record with nothing paid can be deleted." };
			await tx.leaveSalaryPayment.delete({ where: { id } });
			return { ok: true as const, existing };
		});
		if (!outcome.ok) return { success: false, message: outcome.message };

		const { existing } = outcome;
		await logActivity({
			actorId: actor.id,
			targetUserId: existing.userId,
			action: "LEAVE_SALARY_DELETE",
			entityType: "LeaveSalaryPayment",
			entityId: id,
			details: `${actor.name} deleted unpaid leave salary ${existing.entitlementYear} of ${existing.user.fullName} (amount ${existing.amount.toFixed(2)}, arrears ${existing.arrearsAmount.toFixed(2)})`,
		});
		revalidateAll(existing.userId);
		return { success: true, message: "Leave salary record deleted." };
	} catch (error) {
		console.error("Error deleting leave salary:", error);
		return { success: false, message: "Failed to delete leave salary. Please try again." };
	}
}
