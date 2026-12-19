// Links OLD complaints and inventory requests to their building (fills `buildingId` from the stored `buildingName` text).
//
//   pnpm exec tsx scripts/backfill-building-links.ts                 dry run (default): counts only, writes nothing
//   pnpm exec tsx scripts/backfill-building-links.ts --apply         link the matched rows (refused while names are ambiguous/unmatched)
//   pnpm exec tsx scripts/backfill-building-links.ts --apply --allow-partial   link what matches, leave the rest as text
//   pnpm exec tsx scripts/backfill-building-links.ts --verify        read-only: how linked rows compare with their text
//   pnpm exec tsx scripts/backfill-building-links.ts --undo <file> [--apply]   null exactly the links a previous --apply wrote
//   --only-name "<text>" (repeatable) limits the dry run / apply to rows with exactly that text
//   pnpm exec tsx scripts/backfill-building-links.ts --plan <file>                 dry run of a hand-made plan (see below)
//   pnpm exec tsx scripts/backfill-building-links.ts --plan <file> --apply         create the plan's missing buildings (INACTIVE) and link its rows
//   pnpm exec tsx scripts/backfill-building-links.ts --plan <file> --verify-plan   read-only: how the database compares with the plan
//   (--undo <file> also removes the buildings that run created, if nothing points to them any more)
//
// Safe to re-run (idempotent): it only looks at rows with buildingId IS NULL and a non-empty name. Re-run it right after
// deploying the version that writes buildingId: rows the previous version filed meanwhile have only the text.
// Matching, per distinct name: 1) exactly one building (active or not) with exactly that name; 2) else exactly one building
// whose name is equal after trimming, collapsing spaces and ignoring case. Several buildings = ambiguous, none = unmatched:
// both are left unlinked and only reported here (on the console; never commit names or the output file).
// --apply writes ONLY buildingId, with raw SQL (Prisma's updateMany would also bump Complaint.updatedAt), in batches, each
// in a transaction, and saves the ids it linked to scripts/backfill-output/ (gitignored) so --undo can reverse exactly them.
//
// PLAN MODE (--plan <file>): for names the automatic matching leaves alone (buildings removed from the list long ago, spelling
// variants, ...). The file is JSON a person has reviewed; it holds real names, so keep it in scripts/backfill-output/ (gitignored):
//   { "version": 1,
//     "buildings": [ { "key": "new01", "name": "Some Building", "emirate": "Dubai" } ],          // buildings to make sure exist
//     "links": [ { "text": "SOME BUILDING ", "tables": ["Complaint"], "target": { "key": "new01" } },   // stored text -> plan building
//                { "text": "AL BASHA 5", "target": { "buildingId": 16, "name": "AL BASHA-5" } } ] }  // stored text -> existing building
// A plan building is created ONLY if no building has that name (equal ignoring case/extra spaces), always inactive (hidden from
// the forms, kept in history); one that already exists is reused. A link sets buildingId on rows of the listed tables
// ("Complaint", "InventoryRequest"; default both) where buildingId IS NULL and buildingName is EXACTLY that text; nothing else is
// ever written, the same raw-SQL, batched, transactional UPDATE as above. Idempotent (a second run finds nothing to do). The undo
// file lists the buildings created and the [rowId, buildingId] pairs linked. Names in the plan that are not listed are untouched.
// PRIVATE COMPLAINTS are never linked, in any mode: their buildingName is the building the outside customer typed (the private form
// has no building list since 2026-12-19), so it stays exactly as typed. Only Complaint rows with "isPrivate" IS NOT TRUE are matched.
// Uses DIRECT_URL (the non-pooled database URL) from .env, which it loads itself.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PrismaClient } from "../app/generated/prisma";

const BATCH = 500;
const OUTPUT_DIR = path.join("scripts", "backfill-output");

type Table = "Complaint" | "InventoryRequest";
const TABLES: Table[] = ["Complaint", "InventoryRequest"];

/** Extra WHERE condition for rows this script may link: never a private complaint (its building name is typed by the customer). */
function linkable(table: Table, alias = ""): string {
	return table === "Complaint" ? ` AND ${alias}"isPrivate" IS NOT TRUE` : "";
}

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
		`SELECT "buildingName" AS name, COUNT(*)::int AS rows FROM "${table}" WHERE "buildingId" IS NULL AND TRIM(COALESCE("buildingName", '')) <> ''${linkable(table)} GROUP BY "buildingName" ORDER BY COUNT(*) DESC, "buildingName"`
	);
	const [totals] = await prisma.$queryRawUnsafe<{ total: number; linked: number; empty: number; nulls: number; typed: number }[]>(
		`SELECT COUNT(*)::int AS total, COUNT("buildingId")::int AS linked,
		        COUNT(*) FILTER (WHERE "buildingId" IS NULL AND "buildingName" IS NOT NULL AND TRIM("buildingName") = '')::int AS empty,
		        COUNT(*) FILTER (WHERE "buildingId" IS NULL AND "buildingName" IS NULL)::int AS nulls,
		        ${table === "Complaint" ? `COUNT(*) FILTER (WHERE "buildingId" IS NULL AND TRIM("buildingName") <> '' AND "isPrivate" IS TRUE)::int` : "0"} AS typed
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
	console.log(`rows: ${totals.total} | already linked: ${totals.linked} | no building (empty text): ${totals.empty}${table === "Complaint" ? ` | private, building typed by the customer (never linked): ${totals.typed}` : ""}${table === "InventoryRequest" ? ` | legacy (null text, building only in "reason", not touched): ${totals.nulls}` : ""}`);
	console.log(`to link: exact ${s("exact").rows} rows (${s("exact").names} names), normalized ${s("normalized").rows} rows (${s("normalized").names} names)`);
	console.log(`left unlinked: ambiguous ${s("ambiguous").rows} rows (${s("ambiguous").names} names), unmatched ${s("unmatched").rows} rows (${s("unmatched").names} names)`);
	for (const r of results.filter((x) => x.kind === "normalized")) console.log(`  normalized: "${r.text}" -> building #${(r as { building: Building }).building.id} "${(r as { building: Building }).building.buildingName}" (${r.rows} rows)`);
	for (const r of results.filter((x) => x.kind === "ambiguous")) {
		const c = (r as { candidates: Building[] }).candidates.map((b) => `#${b.id}${b.isActive ? "" : " (inactive)"}`).join(", ");
		console.log(`  ambiguous: "${r.text}" (${r.rows} rows) -> ${c}`);
	}
	for (const r of results.filter((x) => x.kind === "unmatched")) console.log(`  unmatched: "${r.text}" (${r.rows} rows)`);
}

/** Set buildingId on the rows of `table` that are still unlinked and carry exactly `text`. Returns how many it linked. */
async function linkText(prisma: PrismaClient, table: Table, text: string, buildingId: number, record: (table: Table, pairs: [number, number][]) => void) {
	let linked = 0;
	const ids = (await prisma.$queryRawUnsafe<{ id: number }[]>(`SELECT id FROM "${table}" WHERE "buildingId" IS NULL AND "buildingName" = $1${linkable(table)} ORDER BY id`, text)).map((x) => x.id);
	for (let i = 0; i < ids.length; i += BATCH) {
		const batch = ids.slice(i, i + BATCH);
		// Only rows still unlinked and still carrying this exact text (a row changed meanwhile is skipped, never overwritten)
		const done = await prisma.$transaction(async (tx) => {
			const updated = await tx.$queryRawUnsafe<{ id: number }[]>(
				`UPDATE "${table}" SET "buildingId" = $1 WHERE id = ANY($2::int[]) AND "buildingId" IS NULL AND "buildingName" = $3${linkable(table)} RETURNING id`,
				buildingId,
				batch,
				text
			);
			return updated.map((u) => u.id);
		});
		record(table, done.map((id) => [id, buildingId]));
		linked += done.length;
	}
	return linked;
}

async function applyTable(prisma: PrismaClient, table: Table, results: NameResult[], record: (table: Table, pairs: [number, number][]) => void) {
	let linked = 0;
	for (const r of results) {
		if (r.kind !== "exact" && r.kind !== "normalized") continue;
		linked += await linkText(prisma, table, r.text, r.building.id, record);
	}
	return linked;
}

// ---------------------------------------------------------------------------------------------------------------------
// Plan mode
// ---------------------------------------------------------------------------------------------------------------------
const EMIRATES = ["Ajman", "Sharjah", "Dubai"]; // the choices of the Add Building form
type PlanBuilding = { key: string; name: string; emirate?: string | null };
type PlanLink = { text: string; tables?: Table[]; target: { key: string } | { buildingId: number; name?: string } };
type Plan = { version: number; buildings: PlanBuilding[]; links: PlanLink[] };
type ResolvedBuilding = { key: string; name: string; emirate: string | null; existing: Building | null };

const cleanName = (s: string) => s.trim().replace(/\s+/g, " ");

function loadPlan(file: string): Plan {
	if (!file || !existsSync(file)) throw new Error("--plan needs the plan JSON file");
	const plan = JSON.parse(readFileSync(file, "utf8")) as Plan;
	if (plan.version !== 1 || !Array.isArray(plan.buildings) || !Array.isArray(plan.links)) throw new Error('The plan must be {"version": 1, "buildings": [...], "links": [...]}');
	return plan;
}

/** Check the plan against the database. Returns every problem found (none = safe to run) plus what it resolves to. */
function resolvePlan(plan: Plan, buildings: Building[]) {
	const errors: string[] = [];
	const resolved = new Map<string, ResolvedBuilding>();
	for (const pb of plan.buildings) {
		const name = cleanName(String(pb.name ?? ""));
		if (!pb.key || resolved.has(pb.key)) errors.push(`plan building key "${pb.key}" is missing or repeated`);
		if (!name) errors.push(`plan building "${pb.key}" has no name`);
		if (name.length > 120) errors.push(`plan building "${pb.key}": name longer than 120 characters`);
		if ([...resolved.values()].some((r) => normalize(r.name) === normalize(name))) errors.push(`two plan buildings have the name "${name}" (ignoring case/spaces)`);
		const matches = buildings.filter((b) => normalize(b.buildingName) === normalize(name));
		if (matches.length > 1) errors.push(`"${name}": ${matches.length} buildings already have this name (#${matches.map((m) => m.id).join(", #")}) - point the links at one of them with buildingId`);
		const existing = matches.length === 1 ? matches[0] : null;
		if (!existing && !EMIRATES.includes(pb.emirate ?? "")) errors.push(`"${name}" must be created but its emirate "${pb.emirate ?? ""}" is not one of ${EMIRATES.join(", ")}`);
		resolved.set(pb.key, { key: pb.key, name, emirate: pb.emirate ?? null, existing });
	}
	const seen = new Set<string>();
	const links = plan.links.map((l) => {
		const tables = (l.tables ?? TABLES).filter((t, i, a) => a.indexOf(t) === i);
		for (const t of tables) if (!TABLES.includes(t)) errors.push(`unknown table "${t}" in the link for "${l.text}"`);
		if (typeof l.text !== "string" || l.text.trim() === "") errors.push("a link has an empty text (rows without a building are never touched)");
		for (const t of tables) {
			if (seen.has(`${t}\u0000${l.text}`)) errors.push(`"${l.text}" is linked twice for ${t}`);
			seen.add(`${t}\u0000${l.text}`);
		}
		let target: { key?: string; id: number | null; label: string } = { id: null, label: "?" };
		if ("key" in l.target) {
			const rb = resolved.get(l.target.key);
			if (!rb) errors.push(`"${l.text}" points to plan building "${l.target.key}", which is not in the plan`);
			else target = { key: rb.key, id: rb.existing?.id ?? null, label: `${rb.existing ? `#${rb.existing.id}` : "NEW"} "${rb.name}"` };
		} else {
			const wanted = l.target.buildingId;
			const b = buildings.find((x) => x.id === wanted);
			if (!b) errors.push(`"${l.text}" points to building #${l.target.buildingId}, which does not exist`);
			else if (l.target.name !== undefined && normalize(b.buildingName) !== normalize(l.target.name)) errors.push(`"${l.text}": building #${b.id} is now called "${b.buildingName}", the plan expects "${l.target.name}"`);
			else target = { id: b.id, label: `#${b.id} "${b.buildingName}"${b.isActive ? "" : " (inactive)"}` };
		}
		return { ...l, tables, targetInfo: target };
	});
	return { errors, resolved, links };
}

async function countUnlinked(prisma: PrismaClient, table: Table, text: string) {
	const [r] = await prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT COUNT(*)::int AS n FROM "${table}" WHERE "buildingId" IS NULL AND "buildingName" = $1${linkable(table)}`, text);
	return r.n;
}

async function planMode(prisma: PrismaClient, file: string, apply: boolean) {
	const plan = loadPlan(file);
	const buildings = await prisma.buildings.findMany({ select: { id: true, buildingName: true, isActive: true } });
	const { errors, resolved, links } = resolvePlan(plan, buildings);
	console.log(`${apply ? "APPLY PLAN" : "PLAN DRY RUN (nothing is written; add --apply)"} - ${buildings.length} buildings now; plan: ${plan.buildings.length} buildings, ${plan.links.length} links`);
	if (errors.length) {
		console.log("\nThe plan has problems - nothing was done:");
		for (const e of errors) console.log("  - " + e);
		process.exitCode = 1;
		return;
	}

	const toCreate = [...resolved.values()].filter((r) => !r.existing);
	console.log(`\nBuildings: ${toCreate.length} to create (inactive), ${resolved.size - toCreate.length} already exist and are reused`);
	for (const r of toCreate) console.log(`  create "${r.name}" (${r.emirate}, inactive)`);
	const perTable: Record<Table, number> = { Complaint: 0, InventoryRequest: 0 };
	let noRows = 0;
	for (const l of links) {
		for (const t of l.tables) {
			const n = await countUnlinked(prisma, t, l.text);
			perTable[t] += n;
			if (n === 0) noRows++;
			console.log(`  ${t}: ${n} unlinked row(s) with text ${JSON.stringify(l.text)} -> ${l.targetInfo.label}`);
		}
	}
	console.log(`\nWould link: ${perTable.Complaint} complaints, ${perTable.InventoryRequest} inventory requests (${noRows} listed text/table pair(s) have no unlinked rows now - already linked or never existed)`);
	for (const t of TABLES) {
		const left = await prisma.$queryRawUnsafe<{ name: string; rows: number }[]>(
			`SELECT "buildingName" AS name, COUNT(*)::int AS rows FROM "${t}" WHERE "buildingId" IS NULL AND TRIM(COALESCE("buildingName", '')) <> ''${linkable(t)} GROUP BY 1 ORDER BY 2 DESC, 1`
		);
		const rest = left.filter((x) => !links.some((l) => l.tables.includes(t) && l.text === x.name));
		console.log(`${t}: after the plan ${rest.reduce((s, x) => s + x.rows, 0)} rows with a name stay unlinked (${rest.length} names)`);
		for (const x of rest) console.log(`    ${x.rows}\t${JSON.stringify(x.name)}`);
	}
	if (!apply) return;

	mkdirSync(OUTPUT_DIR, { recursive: true });
	const out = path.join(OUTPUT_DIR, `building-plan-applied-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
	const created: number[] = [];
	const linkedPairs: Record<Table, [number, number][]> = { Complaint: [], InventoryRequest: [] };
	const save = () => writeFileSync(out, JSON.stringify({ note: "written by scripts/backfill-building-links.ts --plan --apply; undo with --undo <this file> --apply", plan: path.basename(file), createdBuildings: created, links: linkedPairs }));
	save();

	// 1) the missing buildings, inactive. Ids like the Add Building form makes them (8 random digits), never one already used.
	const used = new Set(buildings.map((b) => b.id));
	const idOf = new Map<string, number>();
	for (const r of resolved.values()) if (r.existing) idOf.set(r.key, r.existing.id);
	for (const r of toCreate) {
		let id = 0;
		do id = Number(randomUUID().replace(/\D/g, "").slice(0, 8));
		while (!id || used.has(id));
		used.add(id);
		await prisma.buildings.create({ data: { id, buildingName: r.name, emirate: r.emirate!, isActive: false } });
		created.push(id);
		idOf.set(r.key, id);
		save();
	}
	console.log(`\nCreated ${created.length} inactive buildings`);

	// 2) the links
	const done: Record<Table, number> = { Complaint: 0, InventoryRequest: 0 };
	const record = (table: Table, pairs: [number, number][]) => {
		linkedPairs[table].push(...pairs);
		save();
	};
	for (const l of links) {
		const buildingId = l.targetInfo.key ? idOf.get(l.targetInfo.key)! : l.targetInfo.id!;
		for (const t of l.tables) done[t] += await linkText(prisma, t, l.text, buildingId, record);
	}
	console.log(`Linked ${done.Complaint} complaints, ${done.InventoryRequest} inventory requests`);
	console.log(`Saved the created building ids and the linked row ids to ${out} (keep it; not committed).`);
	await verifyPlan(prisma, file);
}

/** Read-only: how the database compares with the plan, row by row of the plan. */
async function verifyPlan(prisma: PrismaClient, file: string) {
	const plan = loadPlan(file);
	const buildings = await prisma.buildings.findMany({ select: { id: true, buildingName: true, isActive: true } });
	const { errors, resolved, links } = resolvePlan(plan, buildings);
	const missing = errors.filter((e) => !/must be created/.test(e));
	if (missing.length) {
		console.log("\nThe plan does not match the database:");
		for (const e of missing) console.log("  - " + e);
	}
	const idOf = new Map<string, number | null>();
	for (const r of resolved.values()) idOf.set(r.key, r.existing?.id ?? null);
	console.log("\nVerify plan (read-only):");
	const tot = { linkedRight: 0, unlinked: 0, elsewhere: 0 };
	for (const l of links) {
		const id = l.targetInfo.key ? idOf.get(l.targetInfo.key) : l.targetInfo.id;
		for (const t of l.tables) {
			const [r] = await prisma.$queryRawUnsafe<{ right: number; unlinked: number; elsewhere: number }[]>(
				`SELECT COUNT(*) FILTER (WHERE "buildingId" = $2)::int AS "right", COUNT(*) FILTER (WHERE "buildingId" IS NULL)::int AS unlinked, COUNT(*) FILTER (WHERE "buildingId" IS NOT NULL AND "buildingId" IS DISTINCT FROM $2)::int AS elsewhere FROM "${t}" WHERE "buildingName" = $1${linkable(t)}`,
				l.text,
				id ?? -1
			);
			tot.linkedRight += r.right;
			tot.unlinked += r.unlinked;
			tot.elsewhere += r.elsewhere;
			if (r.unlinked || r.elsewhere || !id) console.log(`  ${t} ${JSON.stringify(l.text)}: linked to the planned building ${r.right}, still unlinked ${r.unlinked}, linked to another building ${r.elsewhere}${id ? "" : " (planned building does not exist yet)"}`);
		}
	}
	console.log(`Rows with a planned text: linked to the planned building ${tot.linkedRight}, still unlinked ${tot.unlinked}, linked to a different building ${tot.elsewhere}`);
	for (const r of resolved.values()) {
		if (!r.existing) continue;
		const [x] = await prisma.$queryRawUnsafe<{ active: boolean; emirate: string }[]>(`SELECT "isActive" AS active, emirate FROM "Buildings" WHERE id = $1`, r.existing.id);
		console.log(`  building #${r.existing.id} "${r.name}": ${x.active ? "ACTIVE" : "inactive"}, ${x.emirate}`);
	}
}

async function verify(prisma: PrismaClient) {
	for (const table of TABLES) {
		const [v] = await prisma.$queryRawUnsafe<{ linked: number; same: number; samenorm: number; renamed: number; unlinkedNamed: number }[]>(
			`SELECT COUNT(t."buildingId")::int AS linked,
			        COUNT(*) FILTER (WHERE b."buildingName" = t."buildingName")::int AS same,
			        COUNT(*) FILTER (WHERE b.id IS NOT NULL AND LOWER(REGEXP_REPLACE(TRIM(b."buildingName"), '\\s+', ' ', 'g')) = LOWER(REGEXP_REPLACE(TRIM(t."buildingName"), '\\s+', ' ', 'g')))::int AS samenorm,
			        COUNT(*) FILTER (WHERE b.id IS NOT NULL AND LOWER(REGEXP_REPLACE(TRIM(b."buildingName"), '\\s+', ' ', 'g')) <> LOWER(REGEXP_REPLACE(TRIM(COALESCE(t."buildingName", '')), '\\s+', ' ', 'g')))::int AS renamed,
			        COUNT(*) FILTER (WHERE t."buildingId" IS NULL AND TRIM(COALESCE(t."buildingName", '')) <> ''${linkable(table, "t.")})::int AS "unlinkedNamed"
			 FROM "${table}" t LEFT JOIN "Buildings" b ON b.id = t."buildingId"`
		);
		console.log(`${table}: linked ${v.linked} (text = building name: ${v.same}, equal ignoring case/spaces: ${v.samenorm}, differs - e.g. renamed since: ${v.renamed}); unlinked with a name: ${v.unlinkedNamed}${table === "Complaint" ? " (private complaints' typed names not counted: never linked)" : ""}`);
	}
}

async function undo(prisma: PrismaClient, file: string, apply: boolean) {
	const saved = JSON.parse(readFileSync(file, "utf8")) as { links: Record<Table, [number, number][]>; createdBuildings?: number[] };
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
	// Buildings a plan run created: removed only if no row points to them any more (the foreign key would refuse otherwise)
	for (const id of saved.createdBuildings ?? []) {
		const [r] = await prisma.$queryRawUnsafe<{ refs: number }[]>(
			`SELECT ((SELECT COUNT(*) FROM "Complaint" WHERE "buildingId" = $1) + (SELECT COUNT(*) FROM "InventoryRequest" WHERE "buildingId" = $1))::int AS refs`,
			id
		);
		if (r.refs > 0) {
			console.log(`Building #${id}: still has ${r.refs} row(s) pointing to it (linked by someone else since) - kept`);
			continue;
		}
		if (apply) await prisma.buildings.deleteMany({ where: { id } });
		console.log(`Building #${id} (created by the plan run): ${apply ? "removed" : "would be removed"}`);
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
		const planAt = args.indexOf("--plan");
		if (planAt >= 0) {
			const file = args[planAt + 1];
			if (args.includes("--verify-plan")) return await verifyPlan(prisma, file);
			return await planMode(prisma, file, apply);
		}
		if (args.includes("--verify")) return await verify(prisma);
		const undoAt = args.indexOf("--undo");
		if (undoAt >= 0) {
			const file = args[undoAt + 1];
			if (!file || !existsSync(file)) throw new Error("--undo needs the JSON file a previous --apply wrote");
			return await undo(prisma, file, apply);
		}

		const buildings = await prisma.buildings.findMany({ select: { id: true, buildingName: true, isActive: true } });
		console.log(`${apply ? "APPLY" : "DRY RUN (nothing is written; add --apply)"}: ${buildings.length} buildings${onlyNames.length ? `, only ${onlyNames.length} name(s)` : ""}`);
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
