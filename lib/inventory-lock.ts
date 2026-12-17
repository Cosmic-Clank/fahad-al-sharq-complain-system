// Row locks on inventory items, so a write that validates a quantity against an item's unit and a
// concurrent change of that unit (item edit, custom unit "decimals off") can't interleave:
//   1. the writer locks the item rows INSIDE its transaction, then re-reads the unit and validates;
//   2. the unit changer locks the same rows before it checks the live quantities.
// Whoever locks second sees the other's committed result (Postgres READ COMMITTED), so a part quantity
// can no longer slip into an item that has just become whole-number only.
// `FOR NO KEY UPDATE` is what a plain UPDATE takes: it doesn't block foreign-key checks from inserts of
// requests / transactions that merely refer to the item. Ids are locked in ascending order (no deadlocks).
import { Prisma } from "@/app/generated/prisma";

type Tx = Pick<Prisma.TransactionClient, "$queryRaw">;

export async function lockInventoryItems(tx: Tx, ids: number[]): Promise<void> {
	const unique = [...new Set(ids)].filter((id) => Number.isInteger(id)).sort((a, b) => a - b);
	if (unique.length === 0) return;
	// One Prisma.sql object, never a Prisma.join nested in a $queryRaw`...` template (see restock-cost-actions loadAggregates).
	await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "Inventory" WHERE "id" IN (${Prisma.join(unique)}) ORDER BY "id" FOR NO KEY UPDATE`);
}

/** Locks every item that uses a custom unit (before that unit's "allow decimals" is turned off). */
export async function lockItemsOfCustomUnit(tx: Tx, customUnitId: number): Promise<void> {
	await tx.$queryRaw`SELECT "id" FROM "Inventory" WHERE "customUnitId" = ${customUnitId} ORDER BY "id" FOR NO KEY UPDATE`;
}
