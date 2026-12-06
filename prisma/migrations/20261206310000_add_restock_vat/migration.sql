-- VAT on restocks (additive, nullable: restocks recorded before this have no VAT breakdown).
-- "cost" stays the VAT-INCLUSIVE total of the restock; net = cost - vatAmount.
-- vatRate is a percentage (5 or 0); vatAmount is in AED, rounded to 2 decimals (fils).
ALTER TABLE "InventoryTransaction" ADD COLUMN "vatRate" DOUBLE PRECISION;
ALTER TABLE "InventoryTransaction" ADD COLUMN "vatAmount" DOUBLE PRECISION;

-- Both set together or both empty; sane ranges. (Existing rows have both NULL, so they satisfy this.)
ALTER TABLE "InventoryTransaction" ADD CONSTRAINT "InventoryTransaction_vat_check"
  CHECK (
    ("vatRate" IS NULL AND "vatAmount" IS NULL)
    OR ("vatRate" IS NOT NULL AND "vatAmount" IS NOT NULL AND "vatRate" >= 0 AND "vatRate" <= 100 AND "vatAmount" >= 0)
  );
