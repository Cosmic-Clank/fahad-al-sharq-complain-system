-- Admin corrections of restocks / PO deliveries (additive, all nullable).
ALTER TABLE "InventoryTransaction" ADD COLUMN "editedAt" TIMESTAMP(3);
ALTER TABLE "InventoryTransaction" ADD COLUMN "editedByName" TEXT;
ALTER TABLE "InventoryTransaction" ADD COLUMN "originalQuantity" DOUBLE PRECISION;
ALTER TABLE "InventoryTransaction" ADD COLUMN "supplierName" TEXT;
ALTER TABLE "InventoryTransaction" ADD COLUMN "voidedAt" TIMESTAMP(3);
ALTER TABLE "InventoryTransaction" ADD COLUMN "voidedByName" TEXT;
ALTER TABLE "InventoryTransaction" ADD COLUMN "voidReason" TEXT;
