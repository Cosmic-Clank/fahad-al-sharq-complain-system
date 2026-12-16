"use server";

import prisma from "@/lib/prisma";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage } from "pdf-lib";
import { Buffer } from "node:buffer";
import { UNIT_SELECT } from "@/lib/inventory-units";
import { requireRole } from "@/lib/authz";
import { z } from "zod";
import { isValidSignature } from "@/lib/signature-server";
import { pdfQty, toWinAnsi } from "@/lib/pdf-text";
import { chargeBreakdown } from "@/lib/private-charge";
import type { Prisma } from "@/app/generated/prisma";
import { buildingIdKey, buildingTextKey, LINKED_BUILDING, linkedBuildingName, parseBuildingKey } from "@/lib/building-link";
import { complaintBuildingWhere, loadBuildingIndex } from "@/lib/building-link-server";
import { REPORT_HEADER_PNG_DATA_URL } from "@/lib/pdf-assets/report-header";

// ─────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────
export type ComplaintColumn = "customerPhone" | "buildingName" | "apartmentNumber";
export type PreviewCriterion = ComplaintColumn | "createdAt";

export type UniqueOption = { value: string; label: string };

export type ComplaintPreviewRow = {
	id: string;
	customerName: string;
	customerEmail: string | null;
	customerPhone: string;
	customerAddress: string;
	/** The building's current name (stored text for complaints not linked to a building) */
	buildingName: string;
	apartmentNumber: string | null;
	description?: string | null;
	createdAt: string; // ISO
	images?: string[]; // normalized full URLs (built from imagePaths)
};

type ExtraFilters = {
	/** A building key from getUniqueOptions("buildingName"): "b:<id>" or "t:<text>" (see lib/building-link.ts) */
	buildingName?: string;
	/** If present, we AND: apartmentNumber IN (apartmentNumbers) */
	apartmentNumbers?: string[];
	/** false = a lighter report without the complaint and response photos (default true) */
	includePhotos?: boolean;
};

const reportOptionsSchema = z.object({ includePhotos: z.boolean().optional() });

// ─────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────

const ALLOWED = new Set<ComplaintColumn>(["customerPhone", "buildingName", "apartmentNumber"]);

function fmtDubai(d: Date) {
	return new Intl.DateTimeFormat("en-GB", {
		timeZone: "Asia/Dubai",
		dateStyle: "medium",
		timeStyle: "short",
	}).format(d);
}

/** [start, end) instants covering whole Dubai (UTC+4) calendar days. */
function toUtcDayRange(startDate: string, endDate: string) {
	const start = new Date(`${startDate}T00:00:00.000+04:00`);
	const endExclusive = new Date(`${endDate}T00:00:00.000+04:00`);
	endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);
	return { start, endExclusive };
}

function normalizeImagePaths(raw: unknown): string[] {
	const base = "https://koxptzqfmeasndsaecyo.supabase.co/storage/v1/object/public/complaint-images";
	if (!raw) return [];
	if (Array.isArray(raw))
		return raw
			.map(String)
			.filter(Boolean)
			.map((p) => `${base}/${p}`);
	if (typeof raw === "string") {
		if (raw.includes(",")) {
			return raw
				.split(",")
				.map((s) => s.trim())
				.filter(Boolean)
				.map((p) => `${base}/${p}`);
		}
		return [`${base}/${raw}`];
	}
	return [];
}

async function fetchImageBytes(url: string): Promise<Uint8Array | null> {
	try {
		// A stalled storage request must not hang the whole report
		const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
		if (!res.ok) return null;
		return new Uint8Array(await res.arrayBuffer());
	} catch {
		return null;
	}
}

async function maybeDownscaleJpeg(bytes: Uint8Array, maxW = 900, maxH = 900): Promise<Uint8Array> {
	try {
		const sharpMod = await import("sharp").catch(() => null);
		if (!sharpMod?.default) return bytes;
		const sharp = sharpMod.default;
		const out = await sharp(bytes).rotate().resize({ width: maxW, height: maxH, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 72, mozjpeg: true }).toBuffer();
		return new Uint8Array(out);
	} catch {
		return bytes;
	}
}


/** How many photos are downloaded + downscaled at once (each one holds its original in memory until downscaled). */
const PHOTO_CONCURRENCY = 8;
/**
 * Overall budget for fetching a report's photos. Serverless functions have a hard time limit, so once this has passed the
 * photos not started yet are left out (like a photo that failed to load) and the report is still built and returned.
 */
const PHOTO_BUDGET_MS = 150_000;

/** Fetch and downscale one photo to the bytes that get embedded; null when it can't be fetched. */
async function preparePhoto(url: string): Promise<Uint8Array | null> {
	const raw = await fetchImageBytes(url);
	if (!raw) return null;
	// Only the downscaled bytes are kept; the (much larger) original is released as soon as this returns
	return maybeDownscaleJpeg(raw, 900, 900);
}

/** Embed prepared photo bytes; null when unusable. A single bad upload (HEIC renamed to .png, truncated file…) must not fail the whole PDF. */
async function embedPrepared(doc: PDFDocument, bytes: Uint8Array, url: string): Promise<PDFImage | null> {
	try {
		return await doc.embedJpg(bytes);
	} catch {
		try {
			return await doc.embedPng(bytes); // sharp unavailable and the original is a PNG
		} catch {
			console.warn("Skipping an image that could not be embedded:", url);
			return null;
		}
	}
}

type PhotoLoader = {
	/** The photo as an embedded image in `doc`; null when it is left out or can't be used. Same call order as before. */
	embed(doc: PDFDocument, url: string): Promise<PDFImage | null>;
	/** How many of the report's photos were NOT loaded (the time budget ran out, or the file could not be fetched), and how many it needed */
	skipped: number;
	total: number;
};

/**
 * When photos were left out, a short note at the foot of the first and the last page says so: a report must not look complete when
 * it is not. Call once the pages are drawn, before saving.
 */
function addSkippedPhotosNote(doc: PDFDocument, font: PDFFont, photos: PhotoLoader): void {
	if (photos.skipped <= 0) return;
	const text = toWinAnsi(`Note: ${photos.skipped} of ${photos.total} photo${photos.total === 1 ? "" : "s"} could not be included in this report (loading took too long, or a file could not be read).`);
	const pages = doc.getPages();
	for (const page of pages.length > 1 ? [pages[0], pages[pages.length - 1]] : pages) {
		page.drawText(text, { x: 28, y: 22, size: 8, font, color: rgb(0.78, 0.16, 0.16) });
	}
}

/**
 * Download and downscale every photo a report needs up front, PHOTO_CONCURRENCY at a time (they used to be fetched one by one while
 * the pages were drawn, which made a report take seconds per photo). The pages are then built in the usual order from the results.
 * `include = false` is the "no photos" report: nothing is fetched and every embed returns null.
 */
async function prefetchPhotos(urls: Iterable<string>, include = true): Promise<PhotoLoader> {
	if (!include) return { embed: async () => null, skipped: 0, total: 0 };
	const unique = Array.from(new Set(urls));
	const prepared = new Map<string, Uint8Array | null>();
	const startedAt = Date.now();
	let next = 0;
	let overBudget = 0;
	const worker = async () => {
		while (next < unique.length) {
			const url = unique[next++];
			if (Date.now() - startedAt > PHOTO_BUDGET_MS) {
				prepared.set(url, null);
				overBudget++;
				continue;
			}
			prepared.set(url, await preparePhoto(url));
		}
	};
	await Promise.all(Array.from({ length: Math.min(PHOTO_CONCURRENCY, unique.length) }, worker));
	if (overBudget > 0) console.warn(`Report photo budget (${PHOTO_BUDGET_MS / 1000}s) used up: ${overBudget} of ${unique.length} photos left out`);
	return {
		skipped: unique.filter((u) => prepared.get(u) === null).length,
		total: unique.length,
		async embed(doc, url) {
			// Not prefetched (shouldn't happen): fetch it now, as before
			const bytes = prepared.has(url) ? prepared.get(url)! : await preparePhoto(url);
			return bytes ? embedPrepared(doc, bytes, url) : null;
		},
	};
}

/** Every photo URL a complaint's pages draw: all complaint photos plus the first 3 of each response. */
function complaintPhotoUrls(c: { imagePaths: unknown; responses: { imagePaths: unknown }[] }): string[] {
	return [...normalizeImagePaths(c.imagePaths), ...c.responses.flatMap((r) => normalizeImagePaths(r.imagePaths).slice(0, 3))];
}

/**
 * Grid for the complaint photos: 3, 4 or 5 per row, whichever gives the tallest
 * thumbnails in the space between the "Images" heading and the bottom margin
 * (rows are thumbH + 34 apart). A fixed 3×110pt grid used to overflow when the
 * description was long: row 1 covered the heading and photos 4-5 were dropped.
 */
function photoGrid(count: number, width: number, space: number, pad: number): { cols: number; thumbW: number; thumbH: number } {
	let best = { cols: 3, thumbW: (width - pad * 2) / 3, thumbH: 0 };
	for (const cols of [3, 4, 5]) {
		const rows = Math.ceil(count / cols);
		const thumbW = (width - pad * (cols - 1)) / cols;
		const thumbH = Math.min(110, (space - (rows - 1) * 34) / rows);
		if (thumbH > best.thumbH) best = { cols, thumbW, thumbH };
	}
	return { ...best, thumbH: Math.max(20, best.thumbH) };
}

/** The letterhead is the same on every page: embed it once per document and reuse it. */
const headerImages = new WeakMap<PDFDocument, Promise<PDFImage>>();
function embedHeaderOnce(doc: PDFDocument, base64Data: string): Promise<PDFImage> {
	let img = headerImages.get(doc);
	if (!img) {
		img = doc.embedPng(Buffer.from(base64Data, "base64"));
		headerImages.set(doc, img);
	}
	return img;
}

function humanizeHoursMinutes(totalMs: number) {
	const totalMinutes = Math.max(0, Math.floor(totalMs / 60000));
	const hours = Math.floor(totalMinutes / 60);
	const minutes = totalMinutes % 60;
	return `${hours} ${hours === 1 ? "hour" : "hours"} and ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
}

const CONVENIENT_TIME_LABELS: Record<string, string> = {
	EIGHT_AM_TO_TEN_AM: "8 AM - 10 AM",
	TEN_AM_TO_TWELVE_PM: "10 AM - 12 PM",
	TWELVE_PM_TO_TWO_PM: "12 PM - 2 PM",
	TWO_PM_TO_FOUR_PM: "2 PM - 4 PM",
	FOUR_PM_TO_SIX_PM: "4 PM - 6 PM",
	SIX_PM_TO_EIGHT_PM: "6 PM - 8 PM",
	EIGHT_PM_TO_TEN_PM: "8 PM - 10 PM",
	TEN_PM_TO_TWELVE_AM: "10 PM - 12 AM",
	TWELVE_AM_TO_TWO_AM: "12 AM - 2 AM",
	TWO_AM_TO_FOUR_AM: "2 AM - 4 AM",
	FOUR_AM_TO_SIX_AM: "4 AM - 6 AM",
	SIX_AM_TO_EIGHT_AM: "6 AM - 8 AM",
};

function prettyConvenientTime(value: unknown): string {
	if (!value) return "-";
	const key = String(value);
	return CONVENIENT_TIME_LABELS[key] ?? "-";
}

type DateCriterion = "createdAt";
function isDateCriterion(c?: PreviewCriterion): c is DateCriterion {
	return c === "createdAt";
}

const NOT_PRIVATE: Prisma.ComplaintWhereInput = { OR: [{ isPrivate: false }, { isPrivate: null }] };

/** Complaints of one building, from a building key ("b:<id>" = that building incl. its not-yet-linked rows, "t:<text>" = unlinked text). */
async function buildingFilterWhere(value: unknown): Promise<Prisma.ComplaintWhereInput> {
	const key = parseBuildingKey(value);
	if (!key) throw new Error("Invalid building");
	return complaintBuildingWhere(key, await loadBuildingIndex());
}

async function buildWhere(
	input: {
		criterion?: PreviewCriterion;
		value?: string;
		startDate?: string;
		endDate?: string;
	} & ExtraFilters
): Promise<Prisma.ComplaintWhereInput> {
	const { criterion, value, startDate, endDate, buildingName, apartmentNumbers } = input;
	const and: Prisma.ComplaintWhereInput[] = [NOT_PRIVATE];

	if (isDateCriterion(criterion)) {
		if (!startDate || !endDate) throw new Error("startDate and endDate are required for createdAt");
		const { start, endExclusive } = toUtcDayRange(startDate, endDate);
		and.push({ createdAt: { gte: start, lt: endExclusive } });
	} else if (criterion) {
		if (!ALLOWED.has(criterion)) throw new Error("Invalid column");
		if (value != null && String(value).trim() !== "" && value !== "__ANY__") {
			// The building is matched through its link (value = building key), never by the stored name alone
			and.push(criterion === "buildingName" ? await buildingFilterWhere(value) : { [criterion]: value });
		}
		// A date range narrows any other criterion too (preview and download must match)
		if (startDate && endDate) {
			const { start, endExclusive } = toUtcDayRange(startDate, endDate);
			and.push({ createdAt: { gte: start, lt: endExclusive } });
		}
	}

	if (buildingName && String(buildingName).trim() !== "") {
		and.push(await buildingFilterWhere(buildingName));
	}

	if (Array.isArray(apartmentNumbers) && apartmentNumbers.length > 0) {
		const vals = Array.from(new Set(apartmentNumbers.map((v) => String(v).trim()).filter((v) => v.length > 0)));
		if (vals.length > 0) {
			and.push({ apartmentNumber: { in: vals } });
		}
	}

	return { AND: and };
}

/**
 * The building choices for the report: every building that has (non-private) complaints, linked ones, plus complaints not
 * linked yet whose text is exactly a building's current name, by CURRENT name, and the remaining unlinked texts (e.g. buildings
 * deleted before buildings were deactivated instead) as their own choices. value = building key.
 */
async function buildingOptions(): Promise<UniqueOption[]> {
	const [linked, unlinked, index] = await Promise.all([
		prisma.complaint.groupBy({ by: ["buildingId"], where: { AND: [NOT_PRIVATE, { buildingId: { not: null } }] } }),
		prisma.complaint.groupBy({ by: ["buildingName"], where: { AND: [NOT_PRIVATE, { buildingId: null }] } }),
		loadBuildingIndex(),
	]);
	const labels = new Map<string, string>();
	for (const r of linked) {
		const b = r.buildingId !== null ? index.byId.get(r.buildingId) : undefined;
		if (b) labels.set(buildingIdKey(b.id), b.buildingName);
	}
	for (const r of unlinked) {
		if (!r.buildingName.trim()) continue;
		const id = index.idByName.get(r.buildingName);
		if (id !== undefined) labels.set(buildingIdKey(id), r.buildingName);
		else labels.set(buildingTextKey(r.buildingName), r.buildingName);
	}
	const options = [...labels.entries()].map(([value, label]) => ({ value, label }));
	// Two choices with the same name (two buildings sharing one): tell them apart
	const seen = new Map<string, number>();
	for (const o of options) seen.set(o.label, (seen.get(o.label) ?? 0) + 1);
	for (const o of options) {
		if ((seen.get(o.label) ?? 0) < 2) continue;
		const key = parseBuildingKey(o.value);
		o.label = key?.kind === "id" ? `${o.label} (building #${key.id})` : `${o.label} (old record)`;
	}
	return options.sort((a, b) => a.label.localeCompare(b.label));
}

// ─────────────────────────────────────────────────────────────
// Server Actions
// ─────────────────────────────────────────────────────────────

export async function getUniqueOptions(column: ComplaintColumn, filters?: { buildingName?: string; apartmentNumbers?: string[] }): Promise<UniqueOption[]> {
	if (!(await requireRole(["ADMIN", "EMPLOYEE"]))) return [];
	if (!ALLOWED.has(column)) throw new Error("Invalid column");
	if (column === "buildingName") return buildingOptions();

	// Only these filters are accepted, client values never become arbitrary Prisma conditions
	const and: Prisma.ComplaintWhereInput[] = [NOT_PRIVATE];
	if (typeof filters?.buildingName === "string" && filters.buildingName) {
		if (!parseBuildingKey(filters.buildingName)) return [];
		and.push(await buildingFilterWhere(filters.buildingName));
	}
	if (Array.isArray(filters?.apartmentNumbers) && filters.apartmentNumbers.length > 0) {
		and.push({ apartmentNumber: { in: filters.apartmentNumbers.map((x) => String(x)) } });
	}

	const rows: Record<string, unknown>[] = await prisma.complaint.findMany({
		distinct: [column],
		where: { AND: and },
		select: { [column]: true } as Prisma.ComplaintSelect,
		orderBy: { [column]: "asc" } as Prisma.ComplaintOrderByWithRelationInput,
	});

	return rows
		.map((r) => r[column])
		.filter((v) => v !== null && v !== undefined && String(v).trim() !== "")
		.map((v) => String(v))
		.filter((v, i, arr) => arr.indexOf(v) === i)
		.map((v) => ({ value: v, label: v }));
}

export async function previewComplaints(params: { criterion: PreviewCriterion; value?: string; startDate?: string; endDate?: string; buildingName?: string; apartmentNumbers?: string[]; limit?: number }): Promise<ComplaintPreviewRow[]> {
	if (!(await requireRole(["ADMIN", "EMPLOYEE"]))) return [];
	const limit = Math.min(Math.max(Number(params.limit ?? 50), 1), 500);
	const where = await buildWhere(params);

	const rows = await prisma.complaint.findMany({
		where,
		orderBy: { createdAt: "desc" },
		take: limit,
		select: {
			id: true,
			customerName: true,
			customerEmail: true,
			customerPhone: true,
			customerAddress: true,
			buildingName: true,
			building: LINKED_BUILDING,
			apartmentNumber: true,
			description: true,
			createdAt: true,
			imagePaths: true,
		},
	});

	return rows.map((r) => ({
		id: String(r.id),
		customerName: r.customerName,
		customerEmail: r.customerEmail,
		customerPhone: r.customerPhone,
		customerAddress: r.customerAddress,
		buildingName: linkedBuildingName(r),
		apartmentNumber: r.apartmentNumber,
		description: r.description ?? null,
		createdAt: r.createdAt.toISOString(),
		images: normalizeImagePaths(r.imagePaths),
	}));
}


// ─────────────────────────────────────────────────────────────
// PDF generator (shared renderer used by both)
// ─────────────────────────────────────────────────────────────

type ComplaintsPdfResult = { fileName: string; base64: string };

// ===== MULTI-PAGE =====
export async function generateComplaintsPdfByFilter(column: string, value: unknown, extra?: ExtraFilters & { startDate?: string; endDate?: string }): Promise<ComplaintsPdfResult> {
	if (!(await requireRole(["ADMIN", "EMPLOYEE"]))) throw new Error("Unauthorized. Please log in.");
	const parsedOptions = reportOptionsSchema.safeParse({ includePhotos: extra?.includePhotos });
	if (!parsedOptions.success) throw new Error("Invalid report options.");
	const includePhotos = parsedOptions.data.includePhotos ?? true;
	const where = await buildWhere({
		criterion: column as PreviewCriterion,
		value: typeof value === "string" ? value : String(value),
		startDate: extra?.startDate,
		endDate: extra?.endDate,
		buildingName: extra?.buildingName,
		apartmentNumbers: extra?.apartmentNumbers,
	});

	const complaints = await prisma.complaint.findMany({
		where,
		select: {
			id: true,
			customerName: true,
			customerEmail: true,
			customerPhone: true,
			customerAddress: true,
			buildingName: true,
			building: LINKED_BUILDING,
			apartmentNumber: true,
			description: true,
			imagePaths: true,
			convenientTime: true,
			createdAt: true,
			assignedTo: { select: { fullName: true, username: true } },
			workTimes: {
				select: {
					startTime: true,
					endTime: true,
					user: { select: { fullName: true } },
					workerInitials: true,
					customerInitials: true,
					workerSignatureBase64: true,
					customerSignatureBase64: true,
				},
				orderBy: { startTime: "asc" },
			},
			responses: {
				select: {
					id: true,
					response: true,
					createdAt: true,
					responder: { select: { fullName: true } },
					imagePaths: true,
				},
				orderBy: { createdAt: "asc" },
			},
			inventoryUsages: {
				select: {
					id: true,
					quantityUsed: true,
					notes: true,
					createdAt: true,
					inventory: { select: { itemName: true, itemCode: true, ...UNIT_SELECT } },
					employee: { select: { fullName: true } },
				},
				orderBy: { createdAt: "asc" },
			},
		},
		orderBy: { createdAt: "asc" },
	});

	if (!complaints || complaints.length === 0) {
		throw new Error("No complaints found for the given filter.");
	}

	// Download + downscale all the photos concurrently up front; the pages below are then built in the usual order
	const photos = await prefetchPhotos(
		complaints.flatMap((c) => complaintPhotoUrls(c)),
		includePhotos
	);

	const doc = await PDFDocument.create();
	const font = await doc.embedFont(StandardFonts.Helvetica);
	const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

	const W = 595.28,
		H = 841.89,
		M = 28,
		LH = 13;
	const ink = rgb(0.1, 0.12, 0.16);
	const subt = rgb(0.42, 0.45, 0.5);
	const chipBg = rgb(0.93, 0.95, 0.98);
	const panel = rgb(1, 1, 1);
	const panelBorder = rgb(0.9, 0.92, 0.94);
	const band = rgb(0.14, 0.44, 0.78);

	const totalPages = complaints.length;

	const sanitize = (t: string) => toWinAnsi(t);

	const wrap = (t: string, maxW: number, size = 10, f = font) => {
		const words = sanitize(t).split(/\s+/);
		const lines: string[] = [];
		let line = "";
		for (const w of words) {
			const trial = line ? `${line} ${w}` : w;
			if (f.widthOfTextAtSize(trial, size) > maxW) {
				if (line) lines.push(line);
				line = w;
			} else line = trial;
		}
		if (line) lines.push(line);
		return lines;
	};

	const drawComplaintPage = async (c: (typeof complaints)[number], pageIndex: number) => {
		const page = doc.addPage([W, H]);
		const text = (t: string, x: number, y: number, size = 10, bold = false, color = ink) => {
			page.drawText(sanitize(t), { x, y, size, font: bold ? fontBold : font, color });
		};

		// metrics
		const now = new Date();
		const firstStart = c.workTimes.length ? c.workTimes.reduce((min, wt) => (wt.startTime < min.startTime ? wt : min), c.workTimes[0]) : null;
		const startedOn = firstStart ? firstStart.startTime : null;
		const startedBy = firstStart ? firstStart.user.fullName : null;

		const finishedEntries = c.workTimes.filter((wt) => wt.endTime);
		const endedOn = finishedEntries.length ? new Date(Math.max(...finishedEntries.map((wt) => wt.endTime!.getTime()))) : null;

		const hasOpenIntervals = c.workTimes.some((wt) => !wt.endTime);
		const status = endedOn && !hasOpenIntervals ? "Completed" : c.workTimes.length > 0 ? "In Progress" : "Not started";

		const completedBy = endedOn ? c.workTimes.filter((wt) => wt.endTime && wt.endTime.getTime() === endedOn.getTime()).map((wt) => wt.user.fullName)[0] ?? null : null;

		// ADDED: derive worker/customer signatures from the completion entry
		const completionWT = endedOn ? c.workTimes.find((wt) => wt.endTime && wt.endTime.getTime() === endedOn.getTime()) : null;
		const hasWorkerSignatureImage = endedOn && completionWT?.workerSignatureBase64;
		const hasCustomerSignatureImage = endedOn && completionWT?.customerSignatureBase64;
		const workerSignatureFallback = endedOn ? completionWT?.workerInitials || "-" : "N/A";
		const customerSignatureFallback = endedOn ? completionWT?.customerInitials || "-" : "N/A";

		const totalMs = c.workTimes.reduce((sum, wt) => {
			const end = wt.endTime ?? now;
			return sum + Math.max(0, end.getTime() - wt.startTime.getTime());
		}, 0);
		const timeWorkedFor = humanizeHoursMinutes(totalMs);

		const images = normalizeImagePaths(c.imagePaths);

		// header with full-width image
		try {
			if (REPORT_HEADER_PNG_DATA_URL) {
				let base64Data = REPORT_HEADER_PNG_DATA_URL;
				// Remove data URL prefix if present
				if (base64Data.startsWith("data:")) {
					base64Data = base64Data.split(",")[1];
				}
				const headerImage = await embedHeaderOnce(doc, base64Data);
				const scale = W / headerImage.width;
				const headerHeight = headerImage.height * scale;
				page.drawImage(headerImage, {
					x: 0,
					y: H - headerHeight,
					width: W,
					height: headerHeight,
				});
			}
		} catch (e) {
			console.error("Failed to load header image:", e);
			page.drawRectangle({ x: 0, y: H - 76, width: W, height: 76, color: band });
		}

		// chips
		let chipX = M;
		const chips = [`Created: ${fmtDubai(c.createdAt)}`, c.assignedTo ? `Assigned to: ${c.assignedTo.fullName}` : "Unassigned", endedOn ? `Completed: ${fmtDubai(endedOn)}` : "Not completed"];
		const chipH = 18,
			chipPadX = 6,
			chipsY = H - 100;
		for (const chip of chips) {
			const cw = font.widthOfTextAtSize(chip, 9) + chipPadX * 2;
			page.drawRectangle({
				x: chipX,
				y: chipsY,
				width: cw,
				height: chipH,
				color: chipBg,
				borderColor: panelBorder,
				borderWidth: 1,
			});
			text(chip, chipX + chipPadX, chipsY + 4, 9, false, ink);
			chipX += cw + 6;
		}

		// details (smaller)
		const DETAILS_PANEL_H = 140;
		const FIELD_SPACING = 28;

		const panelTop = H - 130;
		const panelH = DETAILS_PANEL_H;
		page.drawRectangle({
			x: M,
			y: panelTop - panelH,
			width: W - 2 * M,
			height: panelH,
			color: panel,
			borderColor: panelBorder,
			borderWidth: 1,
		});

		const colGap = 18;
		const colW = (W - 2 * M - colGap - 24) / 2;
		let y = panelTop - 24;

		const textField = (label: string, value: string | null, col: 0 | 1) => {
			const x = M + 12 + (col === 1 ? colW + colGap : 0);
			text(label, x, y, 9, false, subt);
			const lines = wrap(value || "-", colW, 10);
			let ly = y - 14;
			for (const ln of lines) {
				text(ln, x, ly, 10);
				ly -= LH;
			}
		};

		textField("Customer Name", c.customerName, 0);
		y -= FIELD_SPACING;
		textField("Customer Email", c.customerEmail ?? "-", 0);
		y -= FIELD_SPACING;
		textField("Customer Phone", c.customerPhone, 0);
		y -= FIELD_SPACING;
		textField("Convenient Time", prettyConvenientTime(c.convenientTime), 0);
		y -= FIELD_SPACING;

		y = panelTop - 24;
		textField("Address", c.customerAddress, 1);
		y -= FIELD_SPACING;
		textField("Building", linkedBuildingName(c), 1);
		y -= FIELD_SPACING;
		textField("Apartment", c.apartmentNumber ?? "-", 1);
		y -= FIELD_SPACING;

		// progress (TWO COLUMNS - DYNAMIC HEIGHT)
		const PROGRESS_ROWS: [string, string][] = [
			["Status", status],
			["Work started on", startedOn ? fmtDubai(startedOn) : "-"],
			["Work started by", startedBy ?? "-"],
			["Work ended on", endedOn ? fmtDubai(endedOn) : "-"],
			["Work completed by", endedOn ? completedBy ?? "-" : "-"],
			["Time worked for", timeWorkedFor],
		];

		if (!hasWorkerSignatureImage && !hasCustomerSignatureImage) {
			PROGRESS_ROWS.push(["Worker signature", workerSignatureFallback]);
			PROGRESS_ROWS.push(["Customer signature", customerSignatureFallback]);
		}

		const ROW_SPACING = 16;
		const TOP_PADDING = 24;
		const BOTTOM_PADDING = 12;
		const rowsPerCol = Math.ceil(PROGRESS_ROWS.length / 2);
		const requiredProgH = TOP_PADDING + rowsPerCol * ROW_SPACING + BOTTOM_PADDING;
		const progH = Math.max(100, requiredProgH);

		const progTop = panelTop - panelH - 12;
		page.drawRectangle({
			x: M,
			y: progTop - progH,
			width: W - 2 * M,
			height: progH,
			color: panel,
			borderColor: panelBorder,
			borderWidth: 1,
		});

		text("Progress", M + 12, progTop - 18, 11, true);

		// Draw progress in 2 columns
		const progColW = (W - 2 * M - 24 - 12) / 2;
		let py = progTop - TOP_PADDING - 6;
		for (let i = 0; i < rowsPerCol; i++) {
			const row1 = PROGRESS_ROWS[i];
			const row2 = PROGRESS_ROWS[i + rowsPerCol];

			if (row1) {
				text(row1[0], M + 12, py, 8, false, subt);
				const val1Lines = wrap(row1[1], progColW - 100, 9);
				text(val1Lines[0] || row1[1], M + 100, py, 9, true);
			}

			if (row2) {
				text(row2[0], M + 12 + progColW + 12, py, 8, false, subt);
				const val2Lines = wrap(row2[1], progColW - 100, 9);
				text(val2Lines[0] || row2[1], M + 100 + progColW + 12, py, 9, true);
			}

			py -= ROW_SPACING;
		}

		// Signatures section (if images exist)
		let descTop = progTop - progH - 12;
		if (hasWorkerSignatureImage || hasCustomerSignatureImage) {
			const sigH = 100;
			const signaturesTop = descTop;
			descTop = descTop - sigH - 12;

			page.drawRectangle({
				x: M,
				y: signaturesTop - sigH,
				width: W - 2 * M,
				height: sigH,
				color: panel,
				borderColor: panelBorder,
				borderWidth: 1,
			});
			text("Signatures", M + 12, signaturesTop - 18, 11, true);

			const sigBoxW = (W - 2 * M - 24 - 12) / 2;
			const sigBoxH = 60;

			// Worker signature
			if (hasWorkerSignatureImage && completionWT?.workerSignatureBase64) {
				try {
					let base64Data = completionWT.workerSignatureBase64;
					// Remove data URL prefix if present
					if (base64Data.startsWith("data:")) {
						base64Data = base64Data.split(",")[1];
					}
					if (!isValidSignature(`data:image/png;base64,${base64Data}`)) throw new Error("Invalid signature image");
					const sigBytes = Buffer.from(base64Data, "base64");
					const workerSigImage = await doc.embedPng(sigBytes);
					const scale = Math.min(sigBoxW / workerSigImage.width, sigBoxH / workerSigImage.height);
					const w = workerSigImage.width * scale;
					const h = workerSigImage.height * scale;
					const imgY = Math.max(M + 76, signaturesTop - 35 - h);
					page.drawImage(workerSigImage, {
						x: M + 12,
						y: imgY,
						width: w,
						height: h,
					});
					text("Worker", M + 12, Math.max(M + 76, imgY - 14), 9, false, subt);
				} catch (e) {
					console.error("Error embedding worker signature:", e);
					text("Worker: " + workerSignatureFallback, M + 12, signaturesTop - 40, 10);
				}
			} else {
				text("Worker: " + workerSignatureFallback, M + 12, signaturesTop - 40, 10);
			}

			// Customer signature
			if (hasCustomerSignatureImage && completionWT?.customerSignatureBase64) {
				try {
					let base64Data = completionWT.customerSignatureBase64;
					// Remove data URL prefix if present
					if (base64Data.startsWith("data:")) {
						base64Data = base64Data.split(",")[1];
					}
					if (!isValidSignature(`data:image/png;base64,${base64Data}`)) throw new Error("Invalid signature image");
					const sigBytes = Buffer.from(base64Data, "base64");
					const customerSigImage = await doc.embedPng(sigBytes);
					const scale = Math.min(sigBoxW / customerSigImage.width, sigBoxH / customerSigImage.height);
					const w = customerSigImage.width * scale;
					const h = customerSigImage.height * scale;
					const imgY = Math.max(M + 76, signaturesTop - 35 - h);
					page.drawImage(customerSigImage, {
						x: M + 12 + sigBoxW + 12,
						y: imgY,
						width: w,
						height: h,
					});
					text("Customer", M + 12 + sigBoxW + 12, Math.max(M + 76, imgY - 14), 9, false, subt);
				} catch (e) {
					console.error("Error embedding customer signature:", e);
					text("Customer: " + customerSignatureFallback, M + 12 + sigBoxW + 12, signaturesTop - 40, 10);
				}
			} else {
				text("Customer: " + customerSignatureFallback, M + 12 + sigBoxW + 12, signaturesTop - 40, 10);
			}
		}

		// description
		const descH = 120;
		page.drawRectangle({
			x: M,
			y: descTop - descH,
			width: W - 2 * M,
			height: descH,
			color: panel,
			borderColor: panelBorder,
			borderWidth: 1,
		});
		text("Description", M + 12, descTop - 18, 11, true);
		if (c.description && c.description.trim()) {
			const lines = wrap(c.description.trim(), W - 2 * M - 24, 10);
			let dy = descTop - 36;
			for (const ln of lines) {
				text(ln, M + 12, dy, 10);
				dy -= LH;
				if (dy < M + 80) break;
			}
		} else {
			text("-", M + 12, descTop - 36, 10, false, subt);
		}

		// images
		const imgsTop = descTop - descH - 12;
		page.drawRectangle({
			x: M,
			y: M + 70,
			width: W - 2 * M,
			height: imgsTop - (M + 70),
			color: panel,
			borderColor: panelBorder,
			borderWidth: 1,
		});
		text(`Images (${images.length})`, M + 12, imgsTop - 18, 11, true);

		if (images.length > 0 && !includePhotos) {
			text("Photos not included in this report.", M + 12, imgsTop - 36, 10, false, subt);
		} else if (images.length > 0) {
			const pad = 10;
			const { cols, thumbW, thumbH } = photoGrid(images.length, W - 2 * M - 24, imgsTop - 36 - (M + 76), pad);
			for (let i = 0; i < images.length; i++) {
				const jpg = await photos.embed(doc, images[i]);
				if (!jpg) continue;
				const ix = M + 12 + (i % cols) * (thumbW + pad);
				const iy = imgsTop - 36 - thumbH - Math.floor(i / cols) * (thumbH + 34);
				const scale = Math.min(thumbW / jpg.width, thumbH / jpg.height);
				const w = jpg.width * scale,
					h = jpg.height * scale;
				page.drawImage(jpg, { x: ix, y: iy, width: w, height: h });
				text(`Image ${i + 1}`, ix, iy - 10, 8, false, subt);
			}
		} else {
			text("No images attached.", M + 12, imgsTop - 36, 10, false, subt);
		}

		// footer
		const footerLeft = `Complaint #${c.id}`;
		const footerRight = `Page ${pageIndex * 2 + 1} of ${totalPages * 2}`;
		text(footerLeft, M, 40, 9, false, subt);
		text(footerRight, W - M - font.widthOfTextAtSize(footerRight, 9), 40, 9, false, subt);
	};

	const drawResponsesPage = async (c: (typeof complaints)[number], pageIndex: number) => {
		const page = doc.addPage([W, H]);
		const text = (t: string, x: number, y: number, size = 10, bold = false, color = ink) => {
			page.drawText(sanitize(t), { x, y, size, font: bold ? fontBold : font, color });
		};

		// header
		try {
			if (REPORT_HEADER_PNG_DATA_URL) {
				let base64Data = REPORT_HEADER_PNG_DATA_URL;
				if (base64Data.startsWith("data:")) {
					base64Data = base64Data.split(",")[1];
				}
				const headerImage = await embedHeaderOnce(doc, base64Data);
				const scale = W / headerImage.width;
				const headerHeight = headerImage.height * scale;
				page.drawImage(headerImage, {
					x: 0,
					y: H - headerHeight,
					width: W,
					height: headerHeight,
				});
			}
		} catch (e) {
			console.error("Failed to load header image:", e);
			page.drawRectangle({ x: 0, y: H - 76, width: W, height: 76, color: band });
		}

		// Title
		text(`Complaint #${c.id} - Responses`, M + 12, H - 110, 16, true);

		let currentY = H - 150;

		// Inventory Items Used section
		const invUsages = c.inventoryUsages;
		if (invUsages && invUsages.length > 0) {
			const invPanelH = Math.max(60, invUsages.length * LH + 48);
			page.drawRectangle({ x: M, y: currentY - invPanelH, width: W - 2 * M, height: invPanelH, color: panel, borderColor: panelBorder, borderWidth: 1 });
			text("Inventory Items Used", M + 12, currentY - 18, 11, true);
			let iy = currentY - 36;
			for (const usage of invUsages) {
				const itemLabel = usage.inventory.itemCode ? `${usage.inventory.itemName} (${usage.inventory.itemCode})` : usage.inventory.itemName;
				const usageLine = `• ${itemLabel}  ×${pdfQty(usage.quantityUsed, usage.inventory)}, used by ${usage.employee.fullName}`;
				text(usageLine, M + 12, iy, 10);
				iy -= LH;
				if (usage.notes) {
					text(`  Note: ${usage.notes}`, M + 20, iy, 9, false, subt);
					iy -= LH;
				}
				if (iy < M + 80) break;
			}
			currentY -= invPanelH + 12;
		}

		if (c.responses.length === 0) {
			page.drawRectangle({
				x: M,
				y: currentY - 60,
				width: W - 2 * M,
				height: 60,
				color: panel,
				borderColor: panelBorder,
				borderWidth: 1,
			});
			text("No responses yet.", M + 12, currentY - 30, 10, false, subt);
		} else {
			for (let i = 0; i < c.responses.length; i++) {
				const resp = c.responses[i];
				const respImages = includePhotos ? normalizeImagePaths(resp.imagePaths) : [];

				// Calculate response panel height
				const responseLines = wrap(resp.response || "-", W - 2 * M - 24, 10);
				const responseTextHeight = Math.max(60, responseLines.length * LH + 40);
				const imageRowHeight = respImages.length > 0 ? 130 : 0;
				const panelHeight = responseTextHeight + imageRowHeight + 20;

				// Check if we need a new page
				if (currentY - panelHeight < M + 80) {
					// Footer for current page
					const footerLeft = `Complaint #${c.id} - Responses`;
					const footerRight = `Page ${pageIndex * 2 + 2} of ${totalPages * 2}`;
					text(footerLeft, M, 40, 9, false, subt);
					text(footerRight, W - M - font.widthOfTextAtSize(footerRight, 9), 40, 9, false, subt);

					// Create new page
					const newPage = doc.addPage([W, H]);
					const newText = (t: string, x: number, y: number, size = 10, bold = false, color = ink) => {
						newPage.drawText(sanitize(t), { x, y, size, font: bold ? fontBold : font, color });
					};

					// Header for new page
					try {
						if (REPORT_HEADER_PNG_DATA_URL) {
							let base64Data = REPORT_HEADER_PNG_DATA_URL;
							if (base64Data.startsWith("data:")) {
								base64Data = base64Data.split(",")[1];
							}
							const headerImage = await embedHeaderOnce(doc, base64Data);
							const scale = W / headerImage.width;
							const headerHeight = headerImage.height * scale;
							newPage.drawImage(headerImage, {
								x: 0,
								y: H - headerHeight,
								width: W,
								height: headerHeight,
							});
						}
					} catch (e) {
						console.error("Failed to load header image:", e);
						newPage.drawRectangle({ x: 0, y: H - 76, width: W, height: 76, color: band });
					}

					newText(`Complaint #${c.id} - Responses (continued)`, M + 12, H - 110, 14, true);
					currentY = H - 150;

					// Continue drawing on new page
					newPage.drawRectangle({
						x: M,
						y: currentY - panelHeight,
						width: W - 2 * M,
						height: panelHeight,
						color: panel,
						borderColor: panelBorder,
						borderWidth: 1,
					});

					// Response header
					newText(`Response #${i + 1}`, M + 12, currentY - 18, 11, true);
					newText(`By: ${resp.responder.fullName}`, M + 200, currentY - 18, 9, false, subt);
					newText(`Date: ${fmtDubai(resp.createdAt)}`, M + 380, currentY - 18, 9, false, subt);

					// Response text
					let ry = currentY - 40;
					for (const line of responseLines) {
						newText(line, M + 12, ry, 10);
						ry -= LH;
					}

					// Response images
					if (respImages.length > 0) {
						const pad = 10,
							thumbW = (W - 2 * M - 24 - pad * 2) / 3,
							thumbH = 100;
						let ix = M + 12;
						const iy = ry - 20;
						for (let j = 0; j < Math.min(respImages.length, 3); j++) {
							const jpg = await photos.embed(doc, respImages[j]);
							if (!jpg) continue;
							const scale = Math.min(thumbW / jpg.width, thumbH / jpg.height);
							const w = jpg.width * scale,
								h = jpg.height * scale;
							newPage.drawImage(jpg, { x: ix, y: Math.max(M + 76, iy - thumbH), width: w, height: h });
							newText(`Img ${j + 1}`, ix, Math.max(M + 64, iy - thumbH - 10), 8, false, subt);
							ix += thumbW + pad;
						}
					}

					currentY -= panelHeight + 12;
					continue;
				}

				// Draw response panel
				page.drawRectangle({
					x: M,
					y: currentY - panelHeight,
					width: W - 2 * M,
					height: panelHeight,
					color: panel,
					borderColor: panelBorder,
					borderWidth: 1,
				});

				// Response header
				text(`Response #${i + 1}`, M + 12, currentY - 18, 11, true);
				text(`By: ${resp.responder.fullName}`, M + 200, currentY - 18, 9, false, subt);
				text(`Date: ${fmtDubai(resp.createdAt)}`, M + 380, currentY - 18, 9, false, subt);

				// Response text
				let ry = currentY - 40;
				for (const line of responseLines) {
					text(line, M + 12, ry, 10);
					ry -= LH;
				}

				// Response images
				if (respImages.length > 0) {
					const pad = 10,
						thumbW = (W - 2 * M - 24 - pad * 2) / 3,
						thumbH = 100;
					let ix = M + 12;
					const iy = ry - 20;
					for (let j = 0; j < Math.min(respImages.length, 3); j++) {
						const jpg = await photos.embed(doc, respImages[j]);
						if (!jpg) continue;
						const scale = Math.min(thumbW / jpg.width, thumbH / jpg.height);
						const w = jpg.width * scale,
							h = jpg.height * scale;
						page.drawImage(jpg, { x: ix, y: Math.max(M + 76, iy - thumbH), width: w, height: h });
						text(`Img ${j + 1}`, ix, Math.max(M + 64, iy - thumbH - 10), 8, false, subt);
						ix += thumbW + pad;
					}
				}

				currentY -= panelHeight + 12;
			}
		}

		// footer
		const footerLeft = `Complaint #${c.id} - Responses`;
		const footerRight = `Page ${pageIndex * 2 + 2} of ${totalPages * 2}`;
		text(footerLeft, M, 40, 9, false, subt);
		text(footerRight, W - M - font.widthOfTextAtSize(footerRight, 9), 40, 9, false, subt);
	};

	for (let i = 0; i < complaints.length; i++) {
		await drawComplaintPage(complaints[i], i);
		await drawResponsesPage(complaints[i], i);
	}

	addSkippedPhotosNote(doc, font, photos);
	const bytes = await doc.save();
	const base64 = Buffer.from(bytes).toString("base64");
	// A building filter's value is a key ("b:12"): name the file after the building instead
	const fileValue = column === "buildingName" ? linkedBuildingName(complaints[0]) : value;
	const safeVal = typeof fileValue === "string" ? fileValue.replace(/[^\w.-]+/g, "_").slice(0, 40) : String(fileValue);
	const fileName = `complaints_${column}_${safeVal}.pdf`;
	return { fileName, base64 };
}

// ===== SINGLE PAGE BY ID =====
export async function generateComplaintPdfById(complaintId: string): Promise<{ fileName: string; base64: string }> {
	const actor = await requireRole(["ADMIN", "EMPLOYEE"]);
	if (!actor) throw new Error("Unauthorized. Please log in.");
	const id = Number(complaintId);

	const complaint = await prisma.complaint.findFirst({
		where: { id },
		select: {
			id: true,
			customerName: true,
			customerEmail: true,
			customerPhone: true,
			customerAddress: true,
			buildingName: true,
			building: LINKED_BUILDING,
			apartmentNumber: true,
			description: true,
			imagePaths: true,
			convenientTime: true,
			createdAt: true,
			assignedTo: { select: { fullName: true, username: true } },
			workTimes: {
				select: {
					startTime: true,
					endTime: true,
					user: { select: { fullName: true } },
					workerInitials: true,
					customerInitials: true,
					workerSignatureBase64: true,
					customerSignatureBase64: true,
				},
				orderBy: { startTime: "asc" },
			},
			responses: {
				select: { id: true, response: true, createdAt: true, responder: { select: { fullName: true } }, imagePaths: true },
				orderBy: { createdAt: "asc" },
			},
			inventoryUsages: {
				select: {
					id: true,
					quantityUsed: true,
					notes: true,
					createdAt: true,
					inventory: { select: { itemName: true, itemCode: true, ...UNIT_SELECT } },
					employee: { select: { fullName: true } },
				},
				orderBy: { createdAt: "asc" },
			},
		},
	});

	if (!complaint) throw new Error("Complaint not found");

	// What the customer was charged on a private job is for admins only (this action is also open to technicians)
	const chargeRow = actor.role === "ADMIN" ? await prisma.complaint.findFirst({ where: { id, isPrivate: true }, select: { chargedAmount: true, chargedVatRate: true, chargedVatAmount: true } }) : null;
	const charge = chargeRow && chargeRow.chargedAmount !== null ? { total: chargeRow.chargedAmount, breakdown: chargeBreakdown(chargeRow.chargedAmount, chargeRow.chargedVatRate, chargeRow.chargedVatAmount) } : null;
	const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

	const now = new Date();
	const firstStart = complaint.workTimes.length ? complaint.workTimes.reduce((min, wt) => (wt.startTime < min.startTime ? wt : min), complaint.workTimes[0]) : null;
	const startedOn = firstStart ? firstStart.startTime : null;
	const startedBy = firstStart ? firstStart.user.fullName : null;

	const finishedEntries = complaint.workTimes.filter((wt) => wt.endTime);
	const endedOn = finishedEntries.length ? new Date(Math.max(...finishedEntries.map((wt) => wt.endTime!.getTime()))) : null;

	const hasOpenIntervals = complaint.workTimes.some((wt) => !wt.endTime);
	const status = endedOn && !hasOpenIntervals ? "Completed" : complaint.workTimes.length > 0 ? "In Progress" : "Not started";

	const completedBy = endedOn ? complaint.workTimes.filter((wt) => wt.endTime && wt.endTime.getTime() === endedOn.getTime()).map((wt) => wt.user.fullName)[0] ?? null : null;

	// ADDED: derive worker/customer signatures from the completion entry
	const completionWT = endedOn ? complaint.workTimes.find((wt) => wt.endTime && wt.endTime.getTime() === endedOn.getTime()) : null;
	const hasWorkerSignatureImage = endedOn && completionWT?.workerSignatureBase64;
	const hasCustomerSignatureImage = endedOn && completionWT?.customerSignatureBase64;
	const workerSignatureFallback = endedOn ? completionWT?.workerInitials || "-" : "N/A";
	const customerSignatureFallback = endedOn ? completionWT?.customerInitials || "-" : "N/A";

	const totalMs = complaint.workTimes.reduce((sum, wt) => {
		const end = wt.endTime ?? now;
		return sum + Math.max(0, end.getTime() - wt.startTime.getTime());
	}, 0);
	const timeWorkedFor = humanizeHoursMinutes(totalMs);

	const images = normalizeImagePaths(complaint.imagePaths);

	// Download + downscale all the photos concurrently up front; the pages below are then built in the usual order
	const photos = await prefetchPhotos(complaintPhotoUrls(complaint));

	const doc = await PDFDocument.create();
	const font = await doc.embedFont(StandardFonts.Helvetica);
	const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

	const W = 595.28,
		H = 841.89,
		M = 28,
		LH = 13;
	const ink = rgb(0.1, 0.12, 0.16);
	const subt = rgb(0.42, 0.45, 0.5);
	const chipBg = rgb(0.93, 0.95, 0.98);
	const panel = rgb(1, 1, 1);
	const panelBorder = rgb(0.9, 0.92, 0.94);
	const band = rgb(0.14, 0.44, 0.78);

	const sanitize = (t: string) => toWinAnsi(t);

	const page = doc.addPage([W, H]);
	const text = (t: string, x: number, y: number, size = 10, bold = false, color = ink) => {
		page.drawText(sanitize(t), { x, y, size, font: bold ? fontBold : font, color });
	};
	const wrap = (t: string, maxW: number, size = 10, f = font) => {
		const words = sanitize(t).split(/\s+/);
		const lines: string[] = [];
		let line = "";
		for (const w of words) {
			const trial = line ? `${line} ${w}` : w;
			if (f.widthOfTextAtSize(trial, size) > maxW) {
				if (line) lines.push(line);
				line = w;
			} else line = trial;
		}
		if (line) lines.push(line);
		return lines;
	};

	// header with full-width image
	try {
		if (REPORT_HEADER_PNG_DATA_URL) {
			let base64Data = REPORT_HEADER_PNG_DATA_URL;
			// Remove data URL prefix if present
			if (base64Data.startsWith("data:")) {
				base64Data = base64Data.split(",")[1];
			}
			const headerImage = await embedHeaderOnce(doc, base64Data);
			const scale = W / headerImage.width;
			const headerHeight = headerImage.height * scale;
			page.drawImage(headerImage, {
				x: 0,
				y: H - headerHeight,
				width: W,
				height: headerHeight,
			});
		}
	} catch (e) {
		console.error("Failed to load header image:", e);
		page.drawRectangle({ x: 0, y: H - 76, width: W, height: 76, color: band });
	}

	// chips
	let chipX = M;
	const chips = [`Created: ${fmtDubai(complaint.createdAt)}`, complaint.assignedTo ? `Assigned to: ${complaint.assignedTo.fullName}` : "Unassigned", endedOn ? `Completed: ${fmtDubai(endedOn)}` : "Not completed"];
	const chipH = 18,
		chipPadX = 6,
		chipsY = H - 100;
	for (const c of chips) {
		const cw = font.widthOfTextAtSize(c, 9) + chipPadX * 2;
		page.drawRectangle({
			x: chipX,
			y: chipsY,
			width: cw,
			height: chipH,
			color: chipBg,
			borderColor: panelBorder,
			borderWidth: 1,
		});
		text(c, chipX + chipPadX, chipsY + 4, 9, false, ink);
		chipX += cw + 6;
	}

	// details (smaller)
	const DETAILS_PANEL_H = 140;
	const FIELD_SPACING = 28;

	const panelTop = H - 130;
	const panelH = DETAILS_PANEL_H;
	page.drawRectangle({
		x: M,
		y: panelTop - panelH,
		width: W - 2 * M,
		height: panelH,
		color: panel,
		borderColor: panelBorder,
		borderWidth: 1,
	});

	const colGap = 18;
	const colW = (W - 2 * M - colGap - 24) / 2;
	let y = panelTop - 24;

	const drawField = (label: string, value: string | null, col: 0 | 1) => {
		const x = M + 12 + (col === 1 ? colW + colGap : 0);
		text(label, x, y, 9, false, subt);
		const lines = wrap(value || "-", colW, 10);
		let ly = y - 14;
		for (const ln of lines) {
			text(ln, x, ly, 10);
			ly -= LH;
		}
	};

	drawField("Customer Name", complaint.customerName, 0);
	y -= FIELD_SPACING;
	drawField("Customer Email", complaint.customerEmail ?? "-", 0);
	y -= FIELD_SPACING;
	drawField("Customer Phone", complaint.customerPhone, 0);
	y -= FIELD_SPACING;
	drawField("Convenient Time", prettyConvenientTime(complaint.convenientTime), 0);
	y -= FIELD_SPACING;

	y = panelTop - 24;
	drawField("Address", complaint.customerAddress, 1);
	y -= FIELD_SPACING;
	drawField("Building", linkedBuildingName(complaint), 1);
	y -= FIELD_SPACING;
	drawField("Apartment", complaint.apartmentNumber ?? "-", 1);
	y -= FIELD_SPACING;

	// progress (TWO COLUMNS - DYNAMIC HEIGHT)
	const PROGRESS_ROWS: [string, string][] = [
		["Status", status],
		["Work started on", startedOn ? fmtDubai(startedOn) : "-"],
		["Work started by", startedBy ?? "-"],
		["Work ended on", endedOn ? fmtDubai(endedOn) : "-"],
		["Work completed by", endedOn ? completedBy ?? "-" : "-"],
		["Time worked for", timeWorkedFor],
	];

	if (!hasWorkerSignatureImage && !hasCustomerSignatureImage) {
		PROGRESS_ROWS.push(["Worker signature", workerSignatureFallback]);
		PROGRESS_ROWS.push(["Customer signature", customerSignatureFallback]);
	}

	// 2-column layout
	const ROW_SPACING = 16;
	const TOP_PADDING = 24;
	const BOTTOM_PADDING = 12;
	const rowsPerCol = Math.ceil(PROGRESS_ROWS.length / 2);
	const requiredProgH = TOP_PADDING + rowsPerCol * ROW_SPACING + BOTTOM_PADDING;
	const progH = Math.max(100, requiredProgH);

	const progTop = panelTop - panelH - 12;
	page.drawRectangle({
		x: M,
		y: progTop - progH,
		width: W - 2 * M,
		height: progH,
		color: panel,
		borderColor: panelBorder,
		borderWidth: 1,
	});

	text("Progress", M + 12, progTop - 18, 11, true);

	// Draw progress in 2 columns
	const progColW = (W - 2 * M - 24 - 12) / 2;
	let py = progTop - TOP_PADDING - 6;
	for (let i = 0; i < rowsPerCol; i++) {
		const row1 = PROGRESS_ROWS[i];
		const row2 = PROGRESS_ROWS[i + rowsPerCol];

		if (row1) {
			text(row1[0], M + 12, py, 8, false, subt);
			const val1Lines = wrap(row1[1], progColW - 100, 9);
			text(val1Lines[0] || row1[1], M + 100, py, 9, true);
		}

		if (row2) {
			text(row2[0], M + 12 + progColW + 12, py, 8, false, subt);
			const val2Lines = wrap(row2[1], progColW - 100, 9);
			text(val2Lines[0] || row2[1], M + 100 + progColW + 12, py, 9, true);
		}

		py -= ROW_SPACING;
	}

	// Signatures section (if images exist)
	let descTop = progTop - progH - 12;
	if (hasWorkerSignatureImage || hasCustomerSignatureImage) {
		const sigH = 100;
		const signaturesTop = descTop;
		descTop = descTop - sigH - 12;

		page.drawRectangle({
			x: M,
			y: signaturesTop - sigH,
			width: W - 2 * M,
			height: sigH,
			color: panel,
			borderColor: panelBorder,
			borderWidth: 1,
		});
		text("Signatures", M + 12, signaturesTop - 18, 11, true);

		const sigBoxW = (W - 2 * M - 24 - 12) / 2;
		const sigBoxH = 60;

		// Worker signature
		if (hasWorkerSignatureImage && completionWT?.workerSignatureBase64) {
			try {
				let base64Data = completionWT.workerSignatureBase64;
				// Remove data URL prefix if present
				if (base64Data.startsWith("data:")) {
					base64Data = base64Data.split(",")[1];
				}
				if (!isValidSignature(`data:image/png;base64,${base64Data}`)) throw new Error("Invalid signature image");
				const sigBytes = Buffer.from(base64Data, "base64");
				const workerSigImage = await doc.embedPng(sigBytes);
				const scale = Math.min(sigBoxW / workerSigImage.width, sigBoxH / workerSigImage.height);
				const w = workerSigImage.width * scale;
				const h = workerSigImage.height * scale;
				const imgY = Math.max(M + 76, signaturesTop - 35 - h);
				page.drawImage(workerSigImage, {
					x: M + 12,
					y: imgY,
					width: w,
					height: h,
				});
				text("Worker", M + 12, Math.max(M + 76, imgY - 14), 9, false, subt);
			} catch (e) {
				console.error("Error embedding worker signature:", e);
				text("Worker: " + workerSignatureFallback, M + 12, signaturesTop - 40, 10);
			}
		} else {
			text("Worker: " + workerSignatureFallback, M + 12, signaturesTop - 40, 10);
		}

		// Customer signature
		if (hasCustomerSignatureImage && completionWT?.customerSignatureBase64) {
			try {
				let base64Data = completionWT.customerSignatureBase64;
				// Remove data URL prefix if present
				if (base64Data.startsWith("data:")) {
					base64Data = base64Data.split(",")[1];
				}
				if (!isValidSignature(`data:image/png;base64,${base64Data}`)) throw new Error("Invalid signature image");
				const sigBytes = Buffer.from(base64Data, "base64");
				const customerSigImage = await doc.embedPng(sigBytes);
				const scale = Math.min(sigBoxW / customerSigImage.width, sigBoxH / customerSigImage.height);
				const w = customerSigImage.width * scale;
				const h = customerSigImage.height * scale;
				const imgY = Math.max(M + 76, signaturesTop - 35 - h);
				page.drawImage(customerSigImage, {
					x: M + 12 + sigBoxW + 12,
					y: imgY,
					width: w,
					height: h,
				});
				text("Customer", M + 12 + sigBoxW + 12, Math.max(M + 76, imgY - 14), 9, false, subt);
			} catch (e) {
				console.error("Error embedding customer signature:", e);
				text("Customer: " + customerSignatureFallback, M + 12 + sigBoxW + 12, signaturesTop - 40, 10);
			}
		} else {
			text("Customer: " + customerSignatureFallback, M + 12 + sigBoxW + 12, signaturesTop - 40, 10);
		}
	}

	// description
	const descH = 120;
	page.drawRectangle({
		x: M,
		y: descTop - descH,
		width: W - 2 * M,
		height: descH,
		color: panel,
		borderColor: panelBorder,
		borderWidth: 1,
	});
	text("Description", M + 12, descTop - 18, 11, true);
	if (complaint.description && complaint.description.trim()) {
		const lines = wrap(complaint.description.trim(), W - 2 * M - 24, 10);
		let dy = descTop - 36;
		for (const ln of lines) {
			text(ln, M + 12, dy, 10);
			dy -= LH;
			if (dy < M + 80) break;
		}
	} else {
		text("-", M + 12, descTop - 36, 10, false, subt);
	}

	// images
	const imgsTop = descTop - descH - 12;
	page.drawRectangle({
		x: M,
		y: M + 70,
		width: W - 2 * M,
		height: imgsTop - (M + 70),
		color: panel,
		borderColor: panelBorder,
		borderWidth: 1,
	});
	text(`Images (${images.length})`, M + 12, imgsTop - 18, 11, true);

	if (images.length > 0) {
		const pad = 10;
		const { cols, thumbW, thumbH } = photoGrid(images.length, W - 2 * M - 24, imgsTop - 36 - (M + 76), pad);
		for (let i = 0; i < images.length; i++) {
			const jpg = await photos.embed(doc, images[i]);
			if (!jpg) continue;
			const ix = M + 12 + (i % cols) * (thumbW + pad);
			const iy = imgsTop - 36 - thumbH - Math.floor(i / cols) * (thumbH + 34);
			const scale = Math.min(thumbW / jpg.width, thumbH / jpg.height);
			const w = jpg.width * scale,
				h = jpg.height * scale;
			page.drawImage(jpg, { x: ix, y: iy, width: w, height: h });
			text(`Image ${i + 1}`, ix, iy - 10, 8, false, subt);
		}
	} else {
		text("No images attached.", M + 12, imgsTop - 36, 10, false, subt);
	}

	// footer
	text(`Complaint #${complaint.id}`, M, 40, 9, false, subt);
	text(`Page 1 of 2`, W - M - font.widthOfTextAtSize("Page 1 of 2", 9), 40, 9, false, subt);

	// ===== SECOND PAGE: RESPONSES =====
	const page2 = doc.addPage([W, H]);
	const text2 = (t: string, x: number, y: number, size = 10, bold = false, color = ink) => {
		page2.drawText(sanitize(t), { x, y, size, font: bold ? fontBold : font, color });
	};

	// header
	try {
		if (REPORT_HEADER_PNG_DATA_URL) {
			let base64Data = REPORT_HEADER_PNG_DATA_URL;
			if (base64Data.startsWith("data:")) {
				base64Data = base64Data.split(",")[1];
			}
			const headerImage = await embedHeaderOnce(doc, base64Data);
			const scale = W / headerImage.width;
			const headerHeight = headerImage.height * scale;
			page2.drawImage(headerImage, {
				x: 0,
				y: H - headerHeight,
				width: W,
				height: headerHeight,
			});
		}
	} catch (e) {
		console.error("Failed to load header image:", e);
		page2.drawRectangle({ x: 0, y: H - 76, width: W, height: 76, color: band });
	}

	// Title
	text2(`Complaint #${complaint.id} - Responses`, M + 12, H - 110, 16, true);

	let currentY = H - 150;

	// Amount charged (private jobs, admins only): labour / work value + VAT = total
	if (charge) {
		const b = charge.breakdown;
		const chargeH = b ? 56 : 68;
		page2.drawRectangle({ x: M, y: currentY - chargeH, width: W - 2 * M, height: chargeH, color: panel, borderColor: panelBorder, borderWidth: 1 });
		text2("Amount charged to customer", M + 12, currentY - 18, 11, true);
		const cols: [string, string][] = b
			? [
					["Labour / work value", `AED ${money(b.net)}`],
					[`VAT ${b.rate}%`, `AED ${money(b.vat)}`],
					["Total (incl. VAT)", `AED ${money(b.gross)}`],
				]
			: [
					["Labour / work value", "-"],
					["VAT", "-"],
					["Total (incl. VAT)", `AED ${money(charge.total)}`],
				];
		cols.forEach(([label, value], i) => {
			const cx = M + 12 + i * 170;
			text2(label, cx, currentY - 34, 8, false, subt);
			text2(value, cx, currentY - 48, 11, true);
		});
		if (!b) text2("Recorded before VAT was added: only the total is known.", M + 12, currentY - 62, 8, false, subt);
		currentY -= chargeH + 12;
	}

	// Inventory Items Used section
	if (complaint.inventoryUsages && complaint.inventoryUsages.length > 0) {
		const invPanelH = Math.max(60, complaint.inventoryUsages.length * LH + 48);
		page2.drawRectangle({ x: M, y: currentY - invPanelH, width: W - 2 * M, height: invPanelH, color: panel, borderColor: panelBorder, borderWidth: 1 });
		text2("Inventory Items Used", M + 12, currentY - 18, 11, true);
		let iy = currentY - 36;
		for (const usage of complaint.inventoryUsages) {
			const itemLabel = usage.inventory.itemCode ? `${usage.inventory.itemName} (${usage.inventory.itemCode})` : usage.inventory.itemName;
			const usageLine = `• ${itemLabel}  ×${pdfQty(usage.quantityUsed, usage.inventory)}, used by ${usage.employee.fullName}`;
			text2(usageLine, M + 12, iy, 10);
			iy -= LH;
			if (usage.notes) {
				text2(`  Note: ${usage.notes}`, M + 20, iy, 9, false, subt);
				iy -= LH;
			}
			if (iy < M + 80) break;
		}
		currentY -= invPanelH + 12;
	}

	if (complaint.responses.length === 0) {
		page2.drawRectangle({
			x: M,
			y: currentY - 60,
			width: W - 2 * M,
			height: 60,
			color: panel,
			borderColor: panelBorder,
			borderWidth: 1,
		});
		text2("No responses yet.", M + 12, currentY - 30, 10, false, subt);
	} else {
		for (let i = 0; i < complaint.responses.length; i++) {
			const resp = complaint.responses[i];
			const respImages = normalizeImagePaths(resp.imagePaths);

			// Calculate response panel height
			const responseLines = wrap(resp.response || "-", W - 2 * M - 24, 10);
			const responseTextHeight = Math.max(60, responseLines.length * LH + 40);
			const imageRowHeight = respImages.length > 0 ? 130 : 0;
			const panelHeight = responseTextHeight + imageRowHeight + 20;

			// Check if we need a new page
			if (currentY - panelHeight < M + 80) {
				// Footer for current page
				text2(`Complaint #${complaint.id} - Responses`, M, 40, 9, false, subt);
				text2(`Page 2 of 2+`, W - M - font.widthOfTextAtSize("Page 2 of 2+", 9), 40, 9, false, subt);

				// Create new page
				const newPage = doc.addPage([W, H]);
				const newText = (t: string, x: number, y: number, size = 10, bold = false, color = ink) => {
					newPage.drawText(sanitize(t), { x, y, size, font: bold ? fontBold : font, color });
				};

				// Header for new page
				try {
					if (REPORT_HEADER_PNG_DATA_URL) {
						let base64Data = REPORT_HEADER_PNG_DATA_URL;
						if (base64Data.startsWith("data:")) {
							base64Data = base64Data.split(",")[1];
						}
						const headerImage = await embedHeaderOnce(doc, base64Data);
						const scale = W / headerImage.width;
						const headerHeight = headerImage.height * scale;
						newPage.drawImage(headerImage, {
							x: 0,
							y: H - headerHeight,
							width: W,
							height: headerHeight,
						});
					}
				} catch (e) {
					console.error("Failed to load header image:", e);
					newPage.drawRectangle({ x: 0, y: H - 76, width: W, height: 76, color: band });
				}

				newText(`Complaint #${complaint.id} - Responses (continued)`, M + 12, H - 110, 14, true);
				currentY = H - 150;

				// Continue drawing on new page with newText function
				newPage.drawRectangle({
					x: M,
					y: currentY - panelHeight,
					width: W - 2 * M,
					height: panelHeight,
					color: panel,
					borderColor: panelBorder,
					borderWidth: 1,
				});

				// Response header
				newText(`Response #${i + 1}`, M + 12, currentY - 18, 11, true);
				newText(`By: ${resp.responder.fullName}`, M + 200, currentY - 18, 9, false, subt);
				newText(`Date: ${fmtDubai(resp.createdAt)}`, M + 380, currentY - 18, 9, false, subt);

				// Response text
				let ry = currentY - 40;
				for (const line of responseLines) {
					newText(line, M + 12, ry, 10);
					ry -= LH;
				}

				// Response images
				if (respImages.length > 0) {
					const pad = 10,
						thumbW = (W - 2 * M - 24 - pad * 2) / 3,
						thumbH = 100;
					let ix = M + 12;
					const iy = ry - 20;
					for (let j = 0; j < Math.min(respImages.length, 3); j++) {
						const jpg = await photos.embed(doc, respImages[j]);
						if (!jpg) continue;
						const scale = Math.min(thumbW / jpg.width, thumbH / jpg.height);
						const w = jpg.width * scale,
							h = jpg.height * scale;
						newPage.drawImage(jpg, { x: ix, y: Math.max(M + 76, iy - thumbH), width: w, height: h });
						newText(`Img ${j + 1}`, ix, Math.max(M + 64, iy - thumbH - 10), 8, false, subt);
						ix += thumbW + pad;
					}
				}

				currentY -= panelHeight + 12;
				continue;
			}

			// Draw response panel
			page2.drawRectangle({
				x: M,
				y: currentY - panelHeight,
				width: W - 2 * M,
				height: panelHeight,
				color: panel,
				borderColor: panelBorder,
				borderWidth: 1,
			});

			// Response header
			text2(`Response #${i + 1}`, M + 12, currentY - 18, 11, true);
			text2(`By: ${resp.responder.fullName}`, M + 200, currentY - 18, 9, false, subt);
			text2(`Date: ${fmtDubai(resp.createdAt)}`, M + 380, currentY - 18, 9, false, subt);

			// Response text
			let ry = currentY - 40;
			for (const line of responseLines) {
				text2(line, M + 12, ry, 10);
				ry -= LH;
			}

			// Response images
			if (respImages.length > 0) {
				const pad = 10,
					thumbW = (W - 2 * M - 24 - pad * 2) / 3,
					thumbH = 100;
				let ix = M + 12;
				const iy = ry - 20;
				for (let j = 0; j < Math.min(respImages.length, 3); j++) {
					const jpg = await photos.embed(doc, respImages[j]);
					if (!jpg) continue;
					const scale = Math.min(thumbW / jpg.width, thumbH / jpg.height);
					const w = jpg.width * scale,
						h = jpg.height * scale;
					page2.drawImage(jpg, { x: ix, y: Math.max(M + 76, iy - thumbH), width: w, height: h });
					text2(`Img ${j + 1}`, ix, Math.max(M + 64, iy - thumbH - 10), 8, false, subt);
					ix += thumbW + pad;
				}
			}

			currentY -= panelHeight + 12;
		}
	}

	// footer page 2
	text2(`Complaint #${complaint.id} - Responses`, M, 40, 9, false, subt);
	text2(`Page 2 of 2`, W - M - font.widthOfTextAtSize("Page 2 of 2", 9), 40, 9, false, subt);

	addSkippedPhotosNote(doc, font, photos);
	const bytes = await doc.save();
	const base64 = Buffer.from(bytes).toString("base64");
	return { fileName: `complaint_${complaint.id}.pdf`, base64 };
}

// Date-range PDF (reuses the filter generator)
export async function generateComplaintsPdfByDateRange(startDate: string | Date, endDate: string | Date, _limit = 1000, extra?: ExtraFilters): Promise<{ fileName: string; base64: string }> {
	if (!(await requireRole(["ADMIN", "EMPLOYEE"]))) throw new Error("Unauthorized. Please log in.");
	const s = startDate instanceof Date ? startDate : new Date(startDate);
	const e = endDate instanceof Date ? endDate : new Date(endDate);
	if (isNaN(+s) || isNaN(+e)) throw new Error("Invalid start or end date");

	return generateComplaintsPdfByFilter("createdAt", `${s.toISOString().slice(0, 10)}_${e.toISOString().slice(0, 10)}`, {
		startDate: s.toISOString().slice(0, 10),
		endDate: e.toISOString().slice(0, 10),
		buildingName: extra?.buildingName,
		apartmentNumbers: extra?.apartmentNumbers,
		includePhotos: extra?.includePhotos,
	});
}
