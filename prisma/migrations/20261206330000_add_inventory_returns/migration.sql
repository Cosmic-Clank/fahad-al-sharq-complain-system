-- Technician returns: items go from a technician's own stock back to the warehouse.
-- Additive only: one new enum value, one enum type, two new tables and one nullable column;
-- nothing existing is changed or rewritten.

-- New transaction type (a return is not a purchase: Restock Costs only reads ADD rows)
ALTER TYPE "TransactionType" ADD VALUE IF NOT EXISTS 'RETURN';

CREATE TYPE "InventoryReturnStatus" AS ENUM ('PENDING', 'RECEIVED', 'REJECTED', 'CANCELLED');

CREATE TABLE "InventoryReturn" (
    "id" SERIAL NOT NULL,
    "employeeId" INTEGER NOT NULL,
    "status" "InventoryReturnStatus" NOT NULL DEFAULT 'PENDING',
    "reason" TEXT,
    "recordedById" INTEGER,
    "decidedById" INTEGER,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InventoryReturn_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "InventoryReturnItem" (
    "id" SERIAL NOT NULL,
    "returnId" INTEGER NOT NULL,
    "inventoryId" INTEGER NOT NULL,
    "quantity" DOUBLE PRECISION NOT NULL,
    "quantityReceived" DOUBLE PRECISION,

    CONSTRAINT "InventoryReturnItem_pkey" PRIMARY KEY ("id"),
    -- hand-written guards (Prisma can't model them): positive quantity, accepted quantity between 0 and what was handed over
    CONSTRAINT "InventoryReturnItem_quantity_check" CHECK ("quantity" > 0),
    CONSTRAINT "InventoryReturnItem_received_check" CHECK ("quantityReceived" IS NULL OR ("quantityReceived" >= 0 AND "quantityReceived" <= "quantity" + 0.000001))
);

ALTER TABLE "InventoryTransaction" ADD COLUMN "returnId" INTEGER;

CREATE INDEX "InventoryReturn_employeeId_idx" ON "InventoryReturn"("employeeId");
CREATE INDEX "InventoryReturn_status_idx" ON "InventoryReturn"("status");
CREATE UNIQUE INDEX "InventoryReturnItem_returnId_inventoryId_key" ON "InventoryReturnItem"("returnId", "inventoryId");
CREATE INDEX "InventoryReturnItem_inventoryId_idx" ON "InventoryReturnItem"("inventoryId");
CREATE INDEX "InventoryTransaction_returnId_idx" ON "InventoryTransaction"("returnId");

ALTER TABLE "InventoryReturn" ADD CONSTRAINT "InventoryReturn_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "InventoryReturn" ADD CONSTRAINT "InventoryReturn_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "InventoryReturn" ADD CONSTRAINT "InventoryReturn_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "InventoryReturnItem" ADD CONSTRAINT "InventoryReturnItem_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "InventoryReturn"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "InventoryReturnItem" ADD CONSTRAINT "InventoryReturnItem_inventoryId_fkey" FOREIGN KEY ("inventoryId") REFERENCES "Inventory"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "InventoryTransaction" ADD CONSTRAINT "InventoryTransaction_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "InventoryReturn"("id") ON DELETE SET NULL ON UPDATE CASCADE;
