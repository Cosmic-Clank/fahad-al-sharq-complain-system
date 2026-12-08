"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { HR_STAFF_ROLES } from "@/lib/hr-roles";
import prismaClient from "@/lib/prisma";
import { logActivity } from "@/lib/activity-log";
import { requireHrAccess } from "@/lib/authz";
import { ALLOWANCE_MESSAGES, ALLOWANCE_TYPES, PAY_KINDS, PAY_KIND_LABELS, allowanceName, describeAllowanceChange, describePayChange, findOverlap, isMonth, validateAllowanceAmount, validateAllowanceValues, MAX_DETAILS_LENGTH, type AllowanceTypeValue, type PayKind } from "@/lib/hr-allowances";

type Result = { success: boolean; message: string };

// FormData values arrive as strings. "" = not entered.
const text = z.preprocess((v) => (typeof v === "string" ? v.trim() : ""), z.string());
const optionalId = z.preprocess((v) => (v === "" || v === null || v === undefined ? undefined : v), z.coerce.number().int().positive().optional());
// Amounts are checked strictly in lib/hr-allowances (2 decimals max, refused not rounded): here only "is it a number".
const amountInput = z.preprocess((v) => (typeof v === "string" && v.trim() !== "" ? Number(v) : NaN), z.number({ invalid_type_error: ALLOWANCE_MESSAGES.amountNumber }));

const allowanceSchema = z.object({
	id: optionalId,
	userId: z.coerce.number().int().positive(),
	type: text,
	customName: text,
	amount: amountInput,
	details: text,
	effectiveFrom: text,
	endMonth: text,
});

const paymentSchema = z.object({
	id: optionalId,
	userId: z.coerce.number().int().positive(),
	kind: text,
	amount: amountInput,
	month: text,
	note: text,
});

function revalidateAll(userId: number) {
	for (const base of ["admin", "hr_manager"]) {
		revalidatePath(`/dashboard/${base}/employees/${userId}/allowances`);
		revalidatePath(`/dashboard/${base}/employees/${userId}/payslips`);
		revalidatePath(`/dashboard/${base}/employees/${userId}/penalties`);
		revalidatePath(`/dashboard/${base}/hr/salary-summary`);
		revalidatePath(`/dashboard/${base}/salary-summary`);
	}
}

const staffMember = (userId: number) => prismaClient.user.findUnique({ where: { id: userId, role: { in: HR_STAFF_ROLES } }, select: { fullName: true } });

// ───────────────────────── recurring allowances (EmployeeAllowance) ─────────────────────────

/** Create (no id) or edit (id) one recurring allowance of an employee. */
export async function saveEmployeeAllowance(formData: FormData): Promise<Result> {
	const actor = await requireHrAccess();
	if (!actor) return { success: false, message: "Only HR can manage allowances." };

	const parsed = allowanceSchema.safeParse({
		id: formData.get("id") ?? "",
		userId: formData.get("userId"),
		type: formData.get("type") ?? "",
		customName: formData.get("customName") ?? "",
		amount: formData.get("amount") ?? "",
		details: formData.get("details") ?? "",
		effectiveFrom: formData.get("effectiveFrom") ?? "",
		endMonth: formData.get("endMonth") ?? "",
	});
	if (!parsed.success) return { success: false, message: `Validation error: ${parsed.error.errors.map((e) => e.message).join("; ")}` };
	const d = parsed.data;
	if (!ALLOWANCE_TYPES.includes(d.type as AllowanceTypeValue)) return { success: false, message: ALLOWANCE_MESSAGES.typeInvalid };

	const values = {
		type: d.type as AllowanceTypeValue,
		customName: d.customName || null, // a name on a fixed type is refused by validateAllowanceValues
		amount: d.amount,
		details: d.details || null,
		effectiveFrom: d.effectiveFrom,
		endMonth: d.endMonth || null,
	};
	const invalid = validateAllowanceValues(values);
	if (invalid) return { success: false, message: invalid };

	const employee = await staffMember(d.userId);
	if (!employee) return { success: false, message: "Employee not found." };

	try {
		// The overlap check and the write run in one transaction under a lock per employee: two saves for the same employee at the
		// same moment queue up, so the second one sees the first and cannot both pass the check (there is no DB constraint for
		// "no overlapping months", which a plain unique index cannot express).
		const outcome = await prismaClient.$transaction(async (tx) => {
			await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('employee-allowance'), ${d.userId}::int)`;
			const others = await tx.employeeAllowance.findMany({ where: { userId: d.userId }, select: { id: true, type: true, customName: true, effectiveFrom: true, endMonth: true } });
			if (findOverlap(values, others, d.id)) return { ok: false as const, message: values.type === "OTHER" ? ALLOWANCE_MESSAGES.overlapName : ALLOWANCE_MESSAGES.overlap };
			if (d.id) {
				const existing = await tx.employeeAllowance.findUnique({ where: { id: d.id } });
				if (!existing || existing.userId !== d.userId) return { ok: false as const, message: "Allowance not found." };
				await tx.employeeAllowance.update({ where: { id: d.id }, data: values });
				return { ok: true as const, id: d.id, changes: describeAllowanceChange(existing, values) };
			}
			return { ok: true as const, id: (await tx.employeeAllowance.create({ data: { userId: d.userId, ...values } })).id, changes: "" };
		});
		if (!outcome.ok) return { success: false, message: outcome.message };
		const { id, changes } = outcome;

		await logActivity({
			actorId: actor.id,
			targetUserId: d.userId,
			action: d.id ? "ALLOWANCE_UPDATE" : "ALLOWANCE_CREATE",
			entityType: "EmployeeAllowance",
			entityId: id,
			details: `${actor.name} ${d.id ? "updated" : "added"} ${allowanceName(values)} of ${values.amount.toFixed(2)} AED per month for ${employee.fullName} (from ${values.effectiveFrom}${values.endMonth ? ` until ${values.endMonth}` : ""})${changes}`,
		});

		revalidateAll(d.userId);
		return { success: true, message: d.id ? "Allowance updated." : "Allowance added." };
	} catch (error) {
		console.error("Error saving allowance:", error);
		return { success: false, message: "Failed to save allowance. Please try again." };
	}
}

export async function deleteEmployeeAllowance(allowanceId: number): Promise<Result> {
	const actor = await requireHrAccess();
	if (!actor) return { success: false, message: "Only HR can manage allowances." };
	if (!Number.isInteger(allowanceId) || allowanceId <= 0) return { success: false, message: "Allowance not found." };

	try {
		const row = await prismaClient.employeeAllowance.findUnique({ where: { id: allowanceId }, include: { user: { select: { fullName: true } } } });
		if (!row) return { success: false, message: "Allowance not found." };

		await prismaClient.employeeAllowance.delete({ where: { id: allowanceId } });

		await logActivity({
			actorId: actor.id,
			targetUserId: row.userId,
			action: "ALLOWANCE_DELETE",
			entityType: "EmployeeAllowance",
			entityId: allowanceId,
			details: `${actor.name} deleted ${allowanceName(row)} of ${row.amount.toFixed(2)} AED per month of ${row.user.fullName} (was from ${row.effectiveFrom}${row.endMonth ? ` until ${row.endMonth}` : ""})`,
		});

		revalidateAll(row.userId);
		return { success: true, message: "Allowance deleted." };
	} catch (error) {
		console.error("Error deleting allowance:", error);
		return { success: false, message: "Failed to delete allowance." };
	}
}

// ───────────────────────── monthly payments: bonus / incentive / overtime (Bonus rows) ─────────────────────────

/** Create (no id) or edit (id) one bonus, incentive or overtime payment for one payslip month. */
export async function saveMonthlyPayment(formData: FormData): Promise<Result> {
	const actor = await requireHrAccess();
	if (!actor) return { success: false, message: "Only HR can manage allowances." };

	const parsed = paymentSchema.safeParse({
		id: formData.get("id") ?? "",
		userId: formData.get("userId"),
		kind: formData.get("kind") ?? "",
		amount: formData.get("amount") ?? "",
		month: formData.get("month") ?? "",
		note: formData.get("note") ?? "",
	});
	if (!parsed.success) return { success: false, message: `Validation error: ${parsed.error.errors.map((e) => e.message).join("; ")}` };
	const d = parsed.data;

	if (!PAY_KINDS.includes(d.kind as PayKind)) return { success: false, message: ALLOWANCE_MESSAGES.kindInvalid };
	const amountError = validateAllowanceAmount(d.amount);
	if (amountError) return { success: false, message: amountError };
	if (!isMonth(d.month)) return { success: false, message: ALLOWANCE_MESSAGES.monthInvalid };
	if (d.note.length > MAX_DETAILS_LENGTH) return { success: false, message: ALLOWANCE_MESSAGES.detailsLength };

	const employee = await staffMember(d.userId);
	if (!employee) return { success: false, message: "Employee not found." };

	const values = { kind: d.kind as PayKind, amount: d.amount, month: d.month, note: d.note || null };
	try {
		let id: number;
		let changes = "";
		if (d.id) {
			const existing = await prismaClient.bonus.findUnique({ where: { id: d.id } });
			if (!existing || existing.userId !== d.userId) return { success: false, message: "Payment not found." };
			changes = describePayChange(existing, values);
			await prismaClient.bonus.update({ where: { id: d.id }, data: values });
			id = d.id;
		} else {
			id = (await prismaClient.bonus.create({ data: { userId: d.userId, ...values } })).id;
		}

		await logActivity({
			actorId: actor.id,
			targetUserId: d.userId,
			action: d.id ? "PAYMENT_UPDATE" : "PAYMENT_CREATE",
			entityType: "Bonus",
			entityId: id,
			details: `${actor.name} ${d.id ? "updated" : "added"} ${PAY_KIND_LABELS[values.kind].toLowerCase()} of ${values.amount.toFixed(2)} AED for ${employee.fullName} (month ${values.month}${values.note ? `: ${values.note}` : ""})${changes}`,
		});

		revalidateAll(d.userId);
		return { success: true, message: d.id ? "Payment updated." : "Payment added — it will appear on that month's payslip." };
	} catch (error) {
		console.error("Error saving monthly payment:", error);
		return { success: false, message: "Failed to save payment. Please try again." };
	}
}

export async function deleteMonthlyPayment(paymentId: number): Promise<Result> {
	const actor = await requireHrAccess();
	if (!actor) return { success: false, message: "Only HR can manage allowances." };
	if (!Number.isInteger(paymentId) || paymentId <= 0) return { success: false, message: "Payment not found." };

	try {
		const row = await prismaClient.bonus.findUnique({ where: { id: paymentId }, include: { user: { select: { fullName: true } } } });
		if (!row) return { success: false, message: "Payment not found." };

		await prismaClient.bonus.delete({ where: { id: paymentId } });

		await logActivity({
			actorId: actor.id,
			targetUserId: row.userId,
			action: "PAYMENT_DELETE",
			entityType: "Bonus",
			entityId: paymentId,
			details: `${actor.name} deleted ${PAY_KIND_LABELS[row.kind].toLowerCase()} of ${row.amount.toFixed(2)} AED of ${row.user.fullName} (month ${row.month}${row.note ? `: ${row.note}` : ""})`,
		});

		revalidateAll(row.userId);
		return { success: true, message: "Payment deleted." };
	} catch (error) {
		console.error("Error deleting monthly payment:", error);
		return { success: false, message: "Failed to delete payment." };
	}
}
