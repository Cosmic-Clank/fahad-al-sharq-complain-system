-- More units of measure + admin-defined units.
-- Additive only: new enum values, one new table, two new nullable columns (+ FKs, indexes, checks).
-- Existing rows and values are not touched (every existing item stays PIECES).

-- Built-in units. CUSTOM marks an item whose unit is a row of "InventoryUnit".
-- (New enum values can't be used in the same transaction, so nothing below refers to them as enum literals.)
ALTER TYPE "Unit" ADD VALUE IF NOT EXISTS 'GALLON';
ALTER TYPE "Unit" ADD VALUE IF NOT EXISTS 'CARTON';
ALTER TYPE "Unit" ADD VALUE IF NOT EXISTS 'ROLL';
ALTER TYPE "Unit" ADD VALUE IF NOT EXISTS 'BOX';
ALTER TYPE "Unit" ADD VALUE IF NOT EXISTS 'CUSTOM';

-- Units added by an admin
CREATE TABLE "InventoryUnit" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "nameAr" TEXT,
    "shortLabel" TEXT NOT NULL,
    "shortLabelAr" TEXT,
    "allowsDecimals" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InventoryUnit_pkey" PRIMARY KEY ("id")
);

-- Names are unique ignoring case (Prisma cannot model an expression index)
CREATE UNIQUE INDEX "InventoryUnit_name_lower_key" ON "InventoryUnit" (lower("name"));

-- Which custom unit an item / a purchase-order line uses (only when its unit is CUSTOM)
ALTER TABLE "Inventory" ADD COLUMN "customUnitId" INTEGER;
ALTER TABLE "PurchaseOrderItem" ADD COLUMN "customUnitId" INTEGER;

CREATE INDEX "Inventory_customUnitId_idx" ON "Inventory"("customUnitId");
CREATE INDEX "PurchaseOrderItem_customUnitId_idx" ON "PurchaseOrderItem"("customUnitId");

-- A unit that is in use can't be deleted (only deactivated)
ALTER TABLE "Inventory" ADD CONSTRAINT "Inventory_customUnitId_fkey" FOREIGN KEY ("customUnitId") REFERENCES "InventoryUnit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PurchaseOrderItem" ADD CONSTRAINT "PurchaseOrderItem_customUnitId_fkey" FOREIGN KEY ("customUnitId") REFERENCES "InventoryUnit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- customUnitId is set exactly when unit = CUSTOM (compared as text: see the note on enum values above)
ALTER TABLE "Inventory" ADD CONSTRAINT "Inventory_customUnit_check" CHECK (("unit"::text = 'CUSTOM') = ("customUnitId" IS NOT NULL));
ALTER TABLE "PurchaseOrderItem" ADD CONSTRAINT "PurchaseOrderItem_customUnit_check" CHECK (("unit"::text = 'CUSTOM') = ("customUnitId" IS NOT NULL));
