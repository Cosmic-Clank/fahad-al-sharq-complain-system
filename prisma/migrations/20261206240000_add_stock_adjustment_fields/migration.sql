-- Stock adjustments (counted quantity vs. system quantity) reuse the existing
-- "ADJUST" TransactionType; these nullable columns hold what an adjustment needs.
-- Additive only: existing rows keep NULLs.
ALTER TABLE "InventoryTransaction" ADD COLUMN "quantityBefore" DOUBLE PRECISION;
ALTER TABLE "InventoryTransaction" ADD COLUMN "quantityAfter" DOUBLE PRECISION;
ALTER TABLE "InventoryTransaction" ADD COLUMN "reason" TEXT;
-- Dubai calendar day the count/adjustment refers to, "YYYY-MM-DD" (createdAt stays the moment it was saved)
ALTER TABLE "InventoryTransaction" ADD COLUMN "adjustmentDate" TEXT;
