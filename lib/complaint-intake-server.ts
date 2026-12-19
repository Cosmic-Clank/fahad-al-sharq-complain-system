// Building and 24h duplicate rules of the public complaint intake, shared by /api/complaints and
// /api/complaints/video-upload-url (which checks them up front so nobody uploads a large video for nothing).
// See docs/ARCHITECTURE.md → "Complaints" (Intake).
import prismaClient from "./prisma";
import { complaintBuildingWhere, findActiveBuilding, loadBuildingIndex } from "./building-link-server";

/** Longest building name a private complaint may type */
export const PRIVATE_BUILDING_NAME_MAX = 200;

export const INTAKE_MESSAGES = {
	buildingRequired: "Building name is required",
	buildingGone: "This building is no longer available. Please reload the page and choose again.",
	duplicateBuilding: "A complaint for this building and apartment was already submitted in the last 24 hours. Please wait before submitting another one.",
	duplicatePrivate: "A complaint with this phone number and apartment was already submitted in the last 24 hours. Please wait before submitting another one.",
} as const;

/**
 * Where a new complaint is:
 * - "linked": one of the company's active buildings (stored as buildingId + the name as a text snapshot);
 * - "typed": a private complaint's own building name, as the customer typed it ("" = none), never linked.
 */
export type IntakeBuilding = { kind: "linked"; id: number; buildingName: string } | { kind: "typed"; text: string };

/**
 * Resolves the building fields of a submission, or returns the message to refuse it with.
 * - Normal (public) complaints: a building from the list is required (`buildingId`, or the exact `buildingName` of one
 *   active building from a form opened before buildings were linked by id). Free text is never accepted.
 * - Private complaints: the `buildingName` text as typed (optional, no lookup). A `buildingId` still posted by a private
 *   form opened before the switch to free text (it picked from the list) is linked as before.
 */
export async function resolveIntakeBuilding(input: { isPrivate: boolean; buildingId?: string; buildingName?: string }): Promise<{ building: IntakeBuilding } | { error: string }> {
	const id = input.buildingId?.trim() ?? "";
	const name = input.buildingName?.trim() ?? "";
	if (input.isPrivate && !id) return { building: { kind: "typed", text: name.slice(0, PRIVATE_BUILDING_NAME_MAX) } };
	if (!id && !name) return { error: INTAKE_MESSAGES.buildingRequired };
	// The building must be an active one (it may have been deactivated or renamed after the form was opened)
	const found = await findActiveBuilding({ id: id || undefined, name: id ? undefined : name });
	return found ? { building: { kind: "linked", id: found.id, buildingName: found.buildingName } } : { error: INTAKE_MESSAGES.buildingGone };
}

/**
 * The message to refuse a repeat submission with, or null:
 * - a listed building: one complaint per building + apartment per 24h (whoever files it);
 * - a private complaint without a listed building: one per phone number + apartment per 24h among private complaints
 *   without a listed building, and, when a building name was typed, only for the same name (ignoring case and outer spaces).
 * `phoneNumber` may be unknown (the video upload step of an old form): the private check is then skipped there and done at intake.
 */
export async function findRecentDuplicate(building: IntakeBuilding, apartmentNumber: string, phoneNumber: string | null): Promise<string | null> {
	const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
	const apartment = apartmentNumber.trim();
	if (building.kind === "linked") {
		const existing = await prismaClient.complaint.findFirst({
			where: { AND: [complaintBuildingWhere({ kind: "id", id: building.id }, await loadBuildingIndex()), { apartmentNumber: apartment, createdAt: { gte: since } }] },
			select: { id: true },
		});
		return existing ? INTAKE_MESSAGES.duplicateBuilding : null;
	}
	if (!phoneNumber) return null;
	const existing = await prismaClient.complaint.findFirst({
		where: {
			isPrivate: true,
			buildingId: null,
			customerPhone: phoneNumber.trim(),
			apartmentNumber: { equals: apartment, mode: "insensitive" },
			createdAt: { gte: since },
			...(building.text ? { buildingName: { equals: building.text, mode: "insensitive" } } : {}),
		},
		select: { id: true },
	});
	return existing ? INTAKE_MESSAGES.duplicatePrivate : null;
}
