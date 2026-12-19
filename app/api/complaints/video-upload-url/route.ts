import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { nanoid } from "nanoid";
import supabaseAdminClient from "@/lib/supabaseAdmin";
import { findRecentDuplicate, PRIVATE_BUILDING_NAME_MAX, resolveIntakeBuilding } from "@/lib/complaint-intake-server";
import { EVIDENCE_MESSAGES, MAX_VIDEO_BYTES, VIDEO_BUCKET, VIDEO_TYPES } from "@/lib/complaint-evidence";

const requestSchema = z.object({
	contentType: z.string(),
	size: z.number().int().positive(),
	// Same building fields as /api/complaints: the normal form sends the building's id (or, opened before buildings were
	// linked by id, its name); the private form sends isPrivate + the typed building name (optional) + the phone number.
	// A private form opened before the switch to free text sends only the id (and no isPrivate), checked as before.
	isPrivate: z.boolean().optional(),
	buildingId: z.string().trim().max(20).optional(),
	buildingName: z.string().trim().max(PRIVATE_BUILDING_NAME_MAX).optional(),
	phoneNumber: z.string().trim().max(20).optional(),
	apartmentNumber: z.string().min(1),
});

/**
 * Issues a one-time signed URL so the complaint form can upload its video
 * straight to Supabase Storage (videos are far too large for a request body).
 */
export async function POST(req: NextRequest) {
	const parsed = requestSchema.safeParse(await req.json().catch(() => null));
	if (!parsed.success) {
		return NextResponse.json({ message: "Invalid input" }, { status: 400 });
	}
	const { contentType, size, isPrivate, buildingId, buildingName, phoneNumber, apartmentNumber } = parsed.data;

	const ext = VIDEO_TYPES[contentType];
	if (!ext || size > MAX_VIDEO_BYTES) {
		return NextResponse.json({ message: EVIDENCE_MESSAGES.invalidVideo }, { status: 400 });
	}

	// A building deactivated or renamed after the form was opened. An old private form (no isPrivate flag) without a
	// building is let through here as before: /api/complaints applies the real rules
	const resolved = await resolveIntakeBuilding({ isPrivate: isPrivate === true || !(buildingId || buildingName), buildingId, buildingName });
	if ("error" in resolved) {
		return NextResponse.json({ message: resolved.error }, { status: 400 });
	}

	// Same 24h duplicate rule as /api/complaints, checked up front so nobody uploads a large video for nothing
	const duplicate = await findRecentDuplicate(resolved.building, apartmentNumber, phoneNumber || null);
	if (duplicate) {
		return NextResponse.json({ message: duplicate }, { status: 429 });
	}

	const path = `${nanoid()}.${ext}`;
	const { data, error } = await supabaseAdminClient.storage.from(VIDEO_BUCKET).createSignedUploadUrl(path);
	if (error || !data) {
		console.error("Error creating signed video upload URL:", error);
		return NextResponse.json({ message: EVIDENCE_MESSAGES.videoUploadFailed }, { status: 500 });
	}

	return NextResponse.json({ path: data.path, signedUrl: data.signedUrl });
}
