"use server";

import { z } from "zod";
import { HR_STAFF_ROLES } from "@/lib/hr-roles";
import prismaClient from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { logActivity } from "@/lib/activity-log";
import { round2 } from "@/lib/hr-payroll";
import { requireHrAccess } from "@/lib/authz";
import { formatTicketPeriod, validateTicketPeriod } from "@/lib/hr-ticket-period";

const ticketSchema = z.object({
	id: z.coerce.number().int().positive().optional().or(z.literal("")),
	userId: z.coerce.number().int().positive(),
	year: z.coerce.number().int().min(2000).max(2100),
	// Entitlement period (2026-2027): required on every new or edited ticket; checked by validateTicketPeriod after parsing.
	periodStartYear: z.string().trim(),
	periodEndYear: z.string().trim(),
	destination: z.string().min(1, "Destination is required").max(200),
	// preprocess: "" must become undefined (z.coerce.number turns "" into 0)
	value: z.preprocess((v) => (v === "" || v === null ? undefined : v), z.coerce.number().min(0).optional()),
	notes: z.string().max(500).optional().or(z.literal("")),
});

type TicketFields = { year: number; destination: string; value: number | null; notes: string | null; periodStartYear: number | null; periodEndYear: number | null };

/** " (changed: period - → 2026-2027, destination A → B)": old → new for every field that changed. */
function describeTicketChange(before: TicketFields, after: TicketFields): string {
	const parts: string[] = [];
	const beforePeriod = formatTicketPeriod(before.periodStartYear, before.periodEndYear);
	const afterPeriod = formatTicketPeriod(after.periodStartYear, after.periodEndYear);
	if (beforePeriod !== afterPeriod) parts.push(`period ${beforePeriod} → ${afterPeriod}`);
	if (before.year !== after.year) parts.push(`year ${before.year} → ${after.year}`);
	if (before.destination !== after.destination) parts.push(`destination ${before.destination} → ${after.destination}`);
	if (before.value !== after.value) parts.push(`value ${before.value ?? "-"} → ${after.value ?? "-"}`);
	if ((before.notes ?? "") !== (after.notes ?? "")) parts.push("notes changed");
	return parts.length ? ` (changed: ${parts.join(", ")})` : "";
}

export async function saveAirlineTicket(formData: FormData) {
	const admin = await requireHrAccess();
	if (!admin) return { success: false, message: "Only admins can manage tickets." };

	const parsed = ticketSchema.safeParse({
		id: formData.get("id") ?? "",
		userId: formData.get("userId"),
		year: formData.get("year"),
		periodStartYear: String(formData.get("periodStartYear") ?? ""),
		periodEndYear: String(formData.get("periodEndYear") ?? ""),
		destination: formData.get("destination"),
		value: formData.get("value") ?? "",
		notes: formData.get("notes") ?? "",
	});
	if (!parsed.success) return { success: false, message: `Validation error: ${parsed.error.errors.map((e) => e.message).join("; ")}` };
	const d = parsed.data;
	const periodError = validateTicketPeriod(d.periodStartYear, d.periodEndYear);
	if (periodError) return { success: false, message: periodError };

	const employee = await prismaClient.user.findUnique({
		where: { id: d.userId, role: { in: HR_STAFF_ROLES } },
		select: { fullName: true },
	});
	if (!employee) return { success: false, message: "Employee not found." };

	const data = {
		year: d.year,
		periodStartYear: Number(d.periodStartYear),
		periodEndYear: Number(d.periodEndYear),
		destination: d.destination,
		value: d.value === undefined ? null : round2(d.value),
		notes: d.notes || null,
	};

	try {
		let ticketId: number;
		let changes = "";
		if (d.id) {
			const existing = await prismaClient.airlineTicket.findUnique({ where: { id: Number(d.id) } });
			if (!existing || existing.userId !== d.userId) return { success: false, message: "Ticket not found." };
			changes = describeTicketChange(existing, data);
			await prismaClient.airlineTicket.update({ where: { id: Number(d.id) }, data });
			ticketId = Number(d.id);
		} else {
			const created = await prismaClient.airlineTicket.create({ data: { userId: d.userId, ...data } });
			ticketId = created.id;
		}

		await logActivity({
			actorId: admin.id,
			targetUserId: d.userId,
			action: d.id ? "TICKET_UPDATE" : "TICKET_CREATE",
			entityType: "AirlineTicket",
			entityId: ticketId,
			details: `${admin.name} ${d.id ? "updated" : "added"} airline ticket ${d.year} → ${d.destination} (period ${formatTicketPeriod(data.periodStartYear, data.periodEndYear)}) for ${employee.fullName}${changes}`,
		});

		revalidatePath(`/dashboard/admin/employees/${d.userId}/tickets`);
		revalidatePath(`/dashboard/hr_manager/employees/${d.userId}/tickets`);
		return { success: true, message: d.id ? "Ticket updated." : "Ticket added." };
	} catch (error) {
		console.error("Error saving ticket:", error);
		return { success: false, message: "Failed to save ticket. Please try again." };
	}
}

export async function deleteAirlineTicket(ticketId: number) {
	const admin = await requireHrAccess();
	if (!admin) return { success: false, message: "Only admins can delete tickets." };

	try {
		const ticket = await prismaClient.airlineTicket.findUnique({
			where: { id: ticketId },
			include: { user: { select: { fullName: true } } },
		});
		if (!ticket) return { success: false, message: "Ticket not found." };

		await prismaClient.airlineTicket.delete({ where: { id: ticketId } });

		await logActivity({
			actorId: admin.id,
			targetUserId: ticket.userId,
			action: "TICKET_DELETE",
			entityType: "AirlineTicket",
			entityId: ticketId,
			details: `${admin.name} deleted airline ticket ${ticket.year} → ${ticket.destination} (period ${formatTicketPeriod(ticket.periodStartYear, ticket.periodEndYear)}) of ${ticket.user.fullName}`,
		});

		revalidatePath(`/dashboard/admin/employees/${ticket.userId}/tickets`);
		revalidatePath(`/dashboard/hr_manager/employees/${ticket.userId}/tickets`);
		return { success: true, message: "Ticket deleted." };
	} catch (error) {
		console.error("Error deleting ticket:", error);
		return { success: false, message: "Failed to delete ticket." };
	}
}
