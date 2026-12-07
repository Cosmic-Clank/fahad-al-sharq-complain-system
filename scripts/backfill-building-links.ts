// Links OLD complaints and inventory requests to their building (fills `buildingId` from the stored `buildingName` text).
//
//   pnpm exec tsx scripts/backfill-building-links.ts                 dry run (default): counts only, writes nothing
//   pnpm exec tsx scripts/backfill-building-links.ts --apply         link the matched rows (refused while names are ambiguous/unmatched)
//   pnpm exec tsx scripts/backfill-building-links.ts --apply --allow-partial   link what matches, leave the rest as text
//   pnpm exec tsx scripts/backfill-building-links.ts --verify        read-only: how linked rows compare with their text
//   pnpm exec tsx scripts/backfill-building-links.ts --undo <file> [--apply]   null exactly the links a previous --apply wrote
//   --only-name "<text>" (repeatable) limits the dry run / apply to rows with exactly that text
//
// Safe to re-run (idempotent): it only looks at rows with buildingId IS NULL and a non-empty name. Re-run it right after
// deploying the version that writes buildingId: rows the previous version filed meanwhile have only the text.
// Matching, per distinct name: 1) exactly one building (active or not) with exactly that name; 2) else exactly one building
// whose name is equal after trimming, collapsing spaces and ignoring case. Several buildings = ambiguous, none = unmatched:
// both are left unlinked and only reported here (on the console — never commit names or the output file).
// --apply writes ONLY buildingId, with raw SQL (Prisma's updateMany would also bump Complaint.updatedAt), in batches, each
// in a transaction, and saves the ids it linked to scripts/backfill-output/ (gitignored) so --undo can reverse exactly them.
// Uses DIRECT_URL (the non-pooled database URL) from .env, which it loads itself.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PrismaClient } from "../app/generated/prisma";

const BATCH = 500;
const OUTPUT_DIR = path.join("scripts", "backfill-output");

type Table = "Complaint" | "InventoryRequest";
const TABLES: Table[] = ["Complaint", "InventoryRequest"];

function loadEnv() {
	if (!existsSync(".env")) throw new Error("Run this from the project folder (no .env here).");
	if (typeof process.loadEnvFile === "function") return process.loadEnvFile(".env");
	for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
		const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
		if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
	}
}

const normalize = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

type Building = { id: number; buildingName: string; isActive: boolean };
type NameResult =
	| { kind: "exact" | "normalized"; text: string; rows: number; building: Building }
	| { kind: "ambiguous"; text: string; rows: number; candidates: Building[] }
	| { kind: "unmatched"; text: string; rows: number };

function matchName(text: string, rows: number, buildings: Building[]): NameResult {
	const exact = buildings.filter((b) => b.buildingName === text);
	if (exact.length === 1) return { kind: "exact", text, rows, building: exact[0] };
	if (exact.length > 1) return { kind: "ambiguous", text, rows, candidates: exact };
	const norm = buildings.filter((b) => normalize(b.buildingName) === normalize(text));
	if (norm.length === 1) return { kind: "normalized", text, rows, building: norm[0] };
	if (norm.length > 1) return { kind: "ambiguous", text, rows, candidates: norm };
	return { kind: "unmatched", text, rows };
}

async function analyse(prisma: PrismaClient, table: Table, buildings: Building[], onlyNames: Set<string> | null) {
	// Distinct names of unlinked rows with a non-empty name, with their row counts
	const names = await prisma.$queryRawUnsafe<{ name: string; rows: number }[]>(
		`SELECT "buildingName" AS name, COUNT(*)::int AS rows FROM "${table}" WHERE "buildingId" IS NULL AND TRIM(COALESCE("buildingName", '')) <> '' GROUP BY "buildingName" ORDER BY COUNT(*) DESC, "buildingName"`
	);
	const [totals] = await prisma.$queryRawUnsafe<{ total: number; linked: number; empty: number; nulls: number }[]>(
		`SELECT COUNT(*)::int AS total, COUNT("buildingId")::int AS linked,
		        COUNT(*) FILTER (WHERE "buildingId" IS NULL AND "buildingName" IS NOT NULL AND TRIM("buildingName") = '')::int AS empty,
		        COUNT(*) FILTER (WHERE "buildingId" IS NULL AND "buildingName" IS NULL)::int AS nulls
		 FROM "${table}"`
	);
	const wanted = onlyNames ? names.filter((n) => onlyNames.has(n.name)) : names;
	return { totals, results: wanted.map((n) => matchName(n.name, n.rows, buildings)) };
}

function sum(results: NameResult[], kind: NameResult["kind"]) {
	const r = results.filter((x) => x.kind === kind);
	return { rows: r.reduce((s, x) => s + x.rows, 0), names: r.length };
}

function printSummary(table: Table, a: Awaited<ReturnType<typeof analyse>>) {
	const { totals, results } = a;
	const s = (k: NameResult["kind"]) => sum(results, k);
	console.log(`\n=== ${table} ===`);
	console.log(`rows: ${totals.total} | already linked: ${totals.linked} | no building (empty text): ${totals.empty}${table === "InventoryRequest" ? ` | legacy (null text, building only in "reason", not touched): ${totals.nulls}` : ""}`);
	console.log(`to link: exact ${s("exact").rows} rows (${s("exact").names} names), normalized ${s("normalized").rows} rows (${s("normalized").names} names)`);
	console.log(`left unlinked: ambiguous ${s("ambiguous").rows} rows (${s("ambiguous").names} names), unmatched ${s("unmatched").rows} rows (${s("unmatched").names} names)`);
	for (const r of results.filter((x) => x.kind === "normalized")) console.log(`  normalized: "${r.text}" -> building #${(r as { building: Building }).building.id} "${(r as { building: Building }).building.buildingName}" (${r.rows} rows)`);
	for (const r of results.filter((x) => x.kind === "ambiguous")) {
		const c = (r as { candidates: Building[] }).candidates.map((b) => `#${b.id}${b.isActive ? "" : " (inactive)"}`).join(", ");
		console.log(`  ambiguous: "${r.text}" (${r.rows} rows) -> ${c}`);
	}
	for (const r of results.filter((x) => x.kind === "unmatched")) console.log(`  unmatched: "${r.text}" (${r.rows} rows)`);
}

async function applyTable(prisma: PrismaClient, table: Table, results: NameResult[], record: (table: Table, pairs: [number, number][]) => void) {
	let linked = 0;
	for (const r of results) {
		if (r.kind !== "exact" && r.kind !== "normalized") continue;
		const ids = (await prisma.$queryRawUnsafe<{ id: number }[]>(`SELECT id FROM "${table}" WHERE "buildingId" IS NULL AND "buildingName" = $1 ORDER BY id`, r.text)).map((x) => x.id);
		for (let i = 0; i < ids.length; i += BATCH) {
			const batch = ids.slice(i, i + BATCH);
			// Only rows still unlinked and still carrying this exact text (a row changed meanwhile is skipped, never overwritten)
			const done = await prisma.$transaction(async (tx) => {
				const updated = await tx.$queryRawUnsafe<{ id: number }[]>(
					`UPDATE "${table}" SET "buildingId" = $1 WHERE id = ANY($2::int[]) AND "buildingId" IS NULL AND "buildingName" = $3 RETURNING id`,
					r.building.id,
					batch,
					r.text
				);
				return updated.map((u) => u.id);
			});
			record(table, done.map((id) => [id, r.building.id]));
			linked += done.length;
		}
	}
	return linked;
}

async function verify(prisma: PrismaClient) {
	for (const table of TABLES) {
		const [v] = await prisma.$queryRawUnsafe<{ linked: number; same: number; samenorm: number; renamed: number; unlinkedNamed: number }[]>(
			`SELECT COUNT(t."buildingId")::int AS linked,
			        COUNT(*) FILTER (WHERE b."buildingName" = t."buildingName")::int AS same,
			        COUNT(*) FILTER (WHERE b.id IS NOT NULL AND LOWER(REGEXP_REPLACE(TRIM(b."buildingName"), '\\s+', ' ', 'g')) = LOWER(REGEXP_REPLACE(TRIM(t."buildingName"), '\\s+', ' ', 'g')))::int AS samenorm,
			        COUNT(*) FILTER (WHERE b.id IS NOT NULL AND LOWER(REGEXP_REPLACE(TRIM(b."buildingName"), '\\s+', ' ', 'g')) <> LOWER(REGEXP_REPLACE(TRIM(COALESCE(t."buildingName", '')), '\\s+', ' ', 'g')))::int AS renamed,
			        COUNT(*) FILTER (WHERE t."buildingId" IS NULL AND TRIM(COALESCE(t."buildingName", '')) <> '')::int AS "unlinkedNamed"
			 FROM "${table}" t LEFT JOIN "Buildings" b ON b.id = t."buildingId"`
		);
		console.log(`${table}: linked ${v.linked} (text = building name: ${v.same}, equal ignoring case/spaces: ${v.samenorm}, differs - e.g. renamed since: ${v.renamed}); unlinked with a name: ${v.unlinkedNamed}`);
	}
}

async function undo(prisma: PrismaClient, file: string, apply: boolean) {
	const saved = JSON.parse(readFileSync(file, "utf8")) as { links: Record<Table, [number, number][]> };
	for (const table of TABLES) {
		const pairs = saved.links[table] ?? [];
		let undone = 0;
		for (let i = 0; i < pairs.length; i += BATCH) {
			const batch = pairs.slice(i, i + BATCH);
			if (!apply) {
				const [c] = await prisma.$queryRawUnsafe<{ n: number }[]>(
					`SELECT COUNT(*)::int AS n FROM "${table}" t JOIN UNNEST($1::int[], $2::int[]) AS u(id, bid) ON t.id = u.id AND t."buildingId" = u.bid`,
					batch.map((p) => p[0]),
					batch.map((p) => p[1])
				);
				undone += c.n;
				continue;
			}
			const n = await prisma.$transaction((tx) =>
				tx.$executeRawUnsafe(
					`UPDATE "${table}" t SET "buildingId" = NULL FROM UNNEST($1::int[], $2::int[]) AS u(id, bid) WHERE t.id = u.id AND t."buildingId" = u.bid`,
					batch.map((p) => p[0]),
					batch.map((p) => p[1])
				)
			);
			undone += n;
		}
		console.log(`${table}: ${apply ? "unlinked" : "would unlink"} ${undone} of ${pairs.length} recorded rows (rows linked to another building since are left alone)`);
	}
	if (!apply) console.log("\nDry run: nothing written. Add --apply to undo.");
}

async function main() {
	const args = process.argv.slice(2);
	const apply = args.includes("--apply");
	const allowPartial = args.includes("--allow-partial");
	const onlyNames = args.flatMap((a, i) => (a === "--only-name" && args[i + 1] !== undefined ? [args[i + 1]] : []));
	loadEnv();
	if (!process.env.DIRECT_URL) throw new Error("DIRECT_URL is not set in .env");
	const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL });
	try {
		if (args.includes("--verify")) return await verify(prisma);
		const undoAt = args.indexOf("--undo");
		if (undoAt >= 0) {
			const file = args[undoAt + 1];
			if (!file || !existsSync(file)) throw new Error("--undo needs the JSON file a previous --apply wrote");
			return await undo(prisma, file, apply);
		}

		const buildings = await prisma.buildings.findMany({ select: { id: true, buildingName: true, isActive: true } });
		console.log(`${apply ? "APPLY" : "DRY RUN (nothing is written; add --apply)"} — ${buildings.length} buildings${onlyNames.length ? ` — only ${onlyNames.length} name(s)` : ""}`);
		const analysed = new Map<Table, Awaited<ReturnType<typeof analyse>>>();
		for (const table of TABLES) {
			const a = await analyse(prisma, table, buildings, onlyNames.length ? new Set(onlyNames) : null);
			analysed.set(table, a);
			printSummary(table, a);
		}
		if (!apply) return;

		const leftOver = [...analysed.values()].reduce((n, a) => n + sum(a.results, "ambiguous").rows + sum(a.results, "unmatched").rows, 0);
		if (leftOver > 0 && !allowPartial) {
			console.log(`\nRefused: ${leftOver} rows have an ambiguous or unmatched name. Decide how to handle them first, or add --allow-partial to link only the matched rows.`);
			process.exitCode = 1;
			return;
		}

		mkdirSync(OUTPUT_DIR, { recursive: true });
		const file = path.join(OUTPUT_DIR, `building-links-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
		const links: Record<Table, [number, number][]> = { Complaint: [], InventoryRequest: [] };
		// Saved after every committed batch, so an interrupted run can still be undone exactly
		const record = (table: Table, pairs: [number, number][]) => {
			links[table].push(...pairs);
			writeFileSync(file, JSON.stringify({ note: "[rowId, buildingId] pairs linked by scripts/backfill-building-links.ts --apply; undo with --undo <this file> --apply", links }));
		};
		record("Complaint", []);
		for (const table of TABLES) {
			const n = await applyTable(prisma, table, analysed.get(table)!.results, record);
			console.log(`${table}: linked ${n} rows`);
		}
		console.log(`\nSaved the linked ids to ${file} (keep it; not committed).`);
		await verify(prisma);
	} finally {
		await prisma.$disconnect();
	}
}

main().catch((e) => {
	console.error(e instanceof Error ? e.message : e);
	process.exitCode = 1;
});
