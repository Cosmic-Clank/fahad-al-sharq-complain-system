-- VAT on private-job charges (additive, nullable: charges recorded before this have no VAT breakdown).
-- "chargedAmount" stays the VAT-INCLUSIVE total charged to the customer; labour/work value = chargedAmount - chargedVatAmount.
-- chargedVatRate is a percentage (5 or 0); chargedVatAmount is in AED, rounded to 2 decimals (fils).
ALTER TABLE "Complaint" ADD COLUMN "chargedVatRate" DOUBLE PRECISION;
ALTER TABLE "Complaint" ADD COLUMN "chargedVatAmount" DOUBLE PRECISION;

-- Both set together or both empty; sane ranges. (Existing rows have both NULL, so they satisfy this.)
ALTER TABLE "Complaint" ADD CONSTRAINT "Complaint_charged_vat_check"
  CHECK (
    ("chargedVatRate" IS NULL AND "chargedVatAmount" IS NULL)
    OR ("chargedVatRate" IS NOT NULL AND "chargedVatAmount" IS NOT NULL AND "chargedAmount" IS NOT NULL
        AND "chargedVatRate" >= 0 AND "chargedVatRate" <= 100 AND "chargedVatAmount" >= 0 AND "chargedVatAmount" <= "chargedAmount")
  );
