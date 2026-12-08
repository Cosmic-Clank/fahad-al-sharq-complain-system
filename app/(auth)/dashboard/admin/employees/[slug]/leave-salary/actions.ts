"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { HR_STAFF_ROLES } from "@/lib/hr-roles";
import prismaClient from "@/lib/prisma";
import { logActivity } from "@/lib/activity-log";
import { requireHrAccess } from "@/lib/authz";
import { currentMonthDubai, todayYmdDubai } from "@/lib/hr-dates";
import { dailyRateOf, describeLeaveSalaryChange, fromFils, LEAVE_SALARY_MESSAGES, toFils, totalDueOf, validateLeaveSalaryValues, validatePaymentDate, type LeaveSalaryValues } from "@/lib/hr-leave-salary";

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
const CHANGED = "This record was changed by someone else. Reload the page and try again.";

/** Create (no id) or edit (id) the leave-salary record of one employee for one entitlement year. */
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

	const values: LeaveSalaryValues = {
		entitlementYear: d.entitlementYear,
		leaveDays: d.leaveDays,
		basicSalary: d.basicSalary,
		amount: d.amount,
		arrearsDays: d.arrearsDays,
		arrearsAmount: d.arrearsAmount,
		paidAmount: d.paidAmount,
		paymentDate: d.paymentDate,
	};
	const problem = validateLeaveSalaryValues(values, thisYearDubai(), todayYmdDubai());
	if (problem) return { success: false, message: problem };
	const notes = d.notes ? d.notes.trim() || null : null;

	const employee = await prismaClient.user.findFirst({ where: { id: d.userId, role: { in: HR_STAFF_ROLES } }, select: { fullName: true } });
	if (!employee) return { success: false, message: "Employee not found." };

	const data = { ...values, dailyRate: dailyRateOf(values.basicSalary), notes };

	try {
		let recordId: number;
		let details: string;
		if (d.id) {
			const existing = await prismaClient.leaveSalaryPayment.findUnique({ where: { id: d.id } });
			if (!existing || existing.userId !== d.userId) return { success: false, message: "Leave salary record not found." };
			if (existing.entitlementYear !== values.entitlementYear) {
				const clash = await prismaClient.leaveSalaryPayment.findUnique({ where: { userId_entitlementYear: { userId: d.userId, entitlementYear: values.entitlementYear } }, select: { id: true } });
				if (clash) return { success: false, message: duplicateYear(values.entitlementYear) };
			}
			// Only write if nobody changed the row since we read it
			const updated = await prismaClient.leaveSalaryPayment.updateMany({ where: { id: d.id, updatedAt: existing.updatedAt }, data });
			if (updated.count === 0) return { success: false, message: CHANGED };
			recordId = d.id;
			details = `${actor.name} updated leave salary ${existing.entitlementYear} of ${employee.fullName}: ${describeLeaveSalaryChange({ ...valuesOf(existing), notes: existing.notes }, { ...values, notes })}`;
		} else {
			const clash = await prismaClient.leaveSalaryPayment.findUnique({ where: { userId_entitlementYear: { userId: d.userId, entitlementYear: values.entitlementYear } }, select: { id: true } });
			if (clash) return { success: false, message: duplicateYear(values.entitlementYear) };
			const created = await prismaClient.leaveSalaryPayment.create({ data: { userId: d.userId, ...data } });
			recordId = created.id;
			details = `${actor.name} added leave salary ${values.entitlementYear} for ${employee.fullName}: ${values.leaveDays} days, amount ${values.amount.toFixed(2)}, arrears ${values.arrearsAmount.toFixed(2)} (${values.arrearsDays} days), due ${totalDueOf(values).toFixed(2)}, paid ${values.paidAmount.toFixed(2)}${values.paymentDate ? ` on ${values.paymentDate}` : ""}`;
		}

		await logActivity({ actorId: actor.id, targetUserId: d.userId, action: d.id ? "LEAVE_SALARY_UPDATE" : "LEAVE_SALARY_CREATE", entityType: "LeaveSalaryPayment", entityId: recordId, details });
		revalidateAll(d.userId);
		return { success: true, message: d.id ? "Leave salary record updated." : "Leave salary record added." };
	} catch (error) {
		if (typeof error === "object" && error && "code" in error && error.code === "P2002") return { success: false, message: duplicateYear(values.entitlementYear) };
		console.error("Error saving leave salary:", error);
		return { success: false, message: "Failed to save leave salary. Please try again." };
	}
}

/** Pays the rest of a record in full on the given (Dubai) date. */
export async function markLeaveSalaryPaid(id: number, paymentDate: string): Promise<Result> {
	const actor = await requireHrAccess();
	if (!actor) return { success: false, message: "Only HR can manage leave salary." };
	if (!Number.isInteger(id) || id <= 0) return { success: false, message: "Leave salary record not found." };
	const dateProblem = validatePaymentDate(typeof paymentDate === "string" ? paymentDate : "", todayYmdDubai());
	if (dateProblem) return { success: false, message: dateProblem };

	try {
		const existing = await prismaClient.leaveSalaryPayment.findUnique({ where: { id }, include: { user: { select: { fullName: true } } } });
		if (!existing) return { success: false, message: "Leave salary record not found." };
		const dueFils = toFils(existing.amount) + toFils(existing.arrearsAmount);
		if (dueFils <= 0) return { success: false, message: LEAVE_SALARY_MESSAGES.nothingDue };
		if (toFils(existing.paidAmount) >= dueFils) return { success: false, message: "This record is already paid in full." };

		const paidAmount = fromFils(dueFils);
		const updated = await prismaClient.leaveSalaryPayment.updateMany({ where: { id, updatedAt: existing.updatedAt }, data: { paidAmount, paymentDate } });
		if (updated.count === 0) return { success: false, message: CHANGED };

		await logActivity({
			actorId: actor.id,
			targetUserId: existing.userId,
			action: "LEAVE_SALARY_PAID",
			entityType: "LeaveSalaryPayment",
			entityId: id,
			details: `${actor.name} marked leave salary ${existing.entitlementYear} of ${existing.user.fullName} as paid: paid ${existing.paidAmount.toFixed(2)} -> ${paidAmount.toFixed(2)}; payment date ${existing.paymentDate ?? "none"} -> ${paymentDate}`,
		});
		revalidateAll(existing.userId);
		return { success: true, message: "Marked as paid." };
	} catch (error) {
		console.error("Error marking leave salary paid:", error);
		return { success: false, message: "Failed to save leave salary. Please try again." };
	}
}

/** Deletes a record that has nothing paid on it (a paid record is a financial record: correct it by editing instead). */
export async function deleteLeaveSalaryPayment(id: number): Promise<Result> {
	const actor = await requireHrAccess();
	if (!actor) return { success: false, message: "Only HR can manage leave salary." };
	if (!Number.isInteger(id) || id <= 0) return { success: false, message: "Leave salary record not found." };

	try {
		const existing = await prismaClient.leaveSalaryPayment.findUnique({ where: { id }, include: { user: { select: { fullName: true } } } });
		if (!existing) return { success: false, message: "Leave salary record not found." };
		if (existing.paidAmount > 0 || existing.paymentDate) return { success: false, message: "Only a record with nothing paid can be deleted." };

		const deleted = await prismaClient.leaveSalaryPayment.deleteMany({ where: { id, paidAmount: 0 } });
		if (deleted.count === 0) return { success: false, message: CHANGED };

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
