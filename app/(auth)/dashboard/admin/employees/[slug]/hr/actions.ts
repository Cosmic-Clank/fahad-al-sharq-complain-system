"use server";

import { z } from "zod";
import { HR_STAFF_ROLES } from "@/lib/hr-roles";
import prismaClient from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { logActivity } from "@/lib/activity-log";
import { round2 } from "@/lib/hr-payroll";
import { requireHrAccess } from "@/lib/authz";
import { jobTitleSchema } from "@/lib/hr-job-title";

const profileSchema = z.object({
	userId: z.coerce.number().int().positive(),
	nationality: z.string().max(100).optional().or(z.literal("")),
	// undefined = the form did not send it (an old page): leave the stored title alone
	jobTitle: jobTitleSchema.optional(),
	joiningDate: z
		.string()
		.regex(/^\d{4}-\d{2}-\d{2}$/)
		.optional()
		.or(z.literal("")),
	basicSalary: z.coerce.number().min(0, "Basic salary cannot be negative"),
	allowances: z.coerce.number().min(0, "Allowances cannot be negative"),
	workStartTime: z.string().regex(/^\d{2}:\d{2}$/, "Work start time must be HH:mm"),
	// preprocess: "" must become undefined (z.coerce.number turns "" into 0)
	leaveSalaryOverride: z.preprocess((v) => (v === "" || v === null ? undefined : v), z.coerce.number().min(0).optional()),
	passportHeldByCompany: z.enum(["true", "false"]),
});

export async function upsertEmployeeProfile(formData: FormData) {
	const admin = await requireHrAccess();
	if (!admin) return { success: false, message: "Only admins can update HR profiles." };

	const parsed = profileSchema.safeParse({
		userId: formData.get("userId"),
		nationality: formData.get("nationality") ?? "",
		jobTitle: formData.has("jobTitle") ? String(formData.get("jobTitle")) : undefined,
		joiningDate: formData.get("joiningDate") ?? "",
		basicSalary: formData.get("basicSalary"),
		allowances: formData.get("allowances"),
		workStartTime: formData.get("workStartTime"),
		leaveSalaryOverride: formData.get("leaveSalaryOverride") ?? "",
		passportHeldByCompany: formData.get("passportHeldByCompany") ?? "true",
	});

	if (!parsed.success) {
		return { success: false, message: `Validation error: ${parsed.error.errors.map((e) => e.message).join("; ")}` };
	}

	const d = parsed.data;

	// Verify the target is an employee-type user
	const employee = await prismaClient.user.findUnique({
		where: { id: d.userId, role: { in: HR_STAFF_ROLES } },
		select: { id: true, fullName: true },
	});
	if (!employee) return { success: false, message: "Employee not found." };

	const oldTitle = (await prismaClient.employeeProfile.findUnique({ where: { userId: d.userId }, select: { jobTitle: true } }))?.jobTitle ?? null;
	const newTitle = d.jobTitle === undefined ? oldTitle : d.jobTitle || null;

	const data = {
		nationality: d.nationality || null,
		jobTitle: newTitle,
		joiningDate: d.joiningDate ? new Date(`${d.joiningDate}T00:00:00Z`) : null,
		basicSalary: round2(d.basicSalary),
		allowances: round2(d.allowances),
		workStartTime: d.workStartTime,
		leaveSalaryOverride: d.leaveSalaryOverride === undefined ? null : round2(d.leaveSalaryOverride),
		passportHeldByCompany: d.passportHeldByCompany === "true",
	};
	// Passport custody is also changed by the handover flow. Only write it when the user
	// changed it in this form, so a stale page doesn't undo a handover signed meanwhile.
	const custodyInitial = formData.get("passportHeldByCompanyInitial");
	const custodyUnchanged = custodyInitial === d.passportHeldByCompany;
	const updateData = custodyUnchanged ? { ...data, passportHeldByCompany: undefined } : data;

	try {
		await prismaClient.employeeProfile.upsert({
			where: { userId: d.userId },
			create: { userId: d.userId, ...data },
			update: updateData,
		});

		await logActivity({
			actorId: admin.id,
			targetUserId: d.userId,
			action: "HR_PROFILE_UPDATE",
			entityType: "EmployeeProfile",
			details: `${admin.name} updated HR profile of ${employee.fullName} (basic ${data.basicSalary}, allowances ${data.allowances}, start ${data.workStartTime})`,
		});

		if (newTitle !== oldTitle) {
			await logActivity({
				actorId: admin.id,
				targetUserId: d.userId,
				action: "HR_JOB_TITLE_UPDATE",
				entityType: "EmployeeProfile",
				details: `${admin.name} changed the job title of ${employee.fullName}: ${oldTitle ? `"${oldTitle}"` : "(none)"} -> ${newTitle ? `"${newTitle}"` : "(none)"}`,
			});
		}

		revalidatePath(`/dashboard/admin/employees/${d.userId}/hr`);
		revalidatePath(`/dashboard/admin/employees/${d.userId}`);
		revalidatePath(`/dashboard/hr_manager/employees/${d.userId}/hr`);
		return { success: true, message: "HR profile saved." };
	} catch (error) {
		console.error("Error saving HR profile:", error);
		return { success: false, message: "Failed to save HR profile. Please try again." };
	}
}
