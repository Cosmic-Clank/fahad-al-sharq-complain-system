// Job title on the HR profile (client-safe). Free text, trimmed, whitespace collapsed, at most 100 characters; empty = not set.
import { z } from "zod";

export const JOB_TITLE_MAX = 100;
export const JOB_TITLE_TOO_LONG = `Job title must be at most ${JOB_TITLE_MAX} characters.`;

/** "  Senior   AC technician " → "Senior AC technician" */
export function normalizeJobTitle(raw: string): string {
	return raw.replace(/\s+/g, " ").trim();
}

/** Zod field: any string in, the normalised title out ("" = clear it). */
export const jobTitleSchema = z
	.string()
	.transform(normalizeJobTitle)
	.pipe(z.string().max(JOB_TITLE_MAX, JOB_TITLE_TOO_LONG));
