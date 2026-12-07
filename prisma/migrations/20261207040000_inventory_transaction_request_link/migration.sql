-- Link a stock movement to the inventory request that caused it (approvals made from now on).
-- Additive only: one nullable column, an index and a foreign key. No existing row is changed
-- (every old transaction keeps requestId = NULL; nothing is back-filled or matched).
ALTER TABLE "InventoryTransaction" ADD COLUMN "requestId" INTEGER;

CREATE INDEX "InventoryTransaction_requestId_idx" ON "InventoryTransaction"("requestId");

ALTER TABLE "InventoryTransaction" ADD CONSTRAINT "InventoryTransaction_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "InventoryRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;
