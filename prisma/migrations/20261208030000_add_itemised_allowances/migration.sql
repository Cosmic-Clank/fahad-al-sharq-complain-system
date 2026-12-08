-- Itemised allowances (additive; no existing row is updated).
--   * EmployeeAllowance: new table of RECURRING monthly allowances (housing, transportation, phone, other), each with an
--     amount, details and the months it applies to. The old lump sum EmployeeProfile.allowances is NOT touched: the app
--     keeps counting it as before (shown as "general allowance") next to these rows.
--   * Bonus.kind: the existing per-month payments table now also carries incentives and overtime. ADD COLUMN ... DEFAULT
--     with a constant is metadata-only in PostgreSQL, so existing rows are not rewritten and read as 'BONUS'.
CREATE TYPE "AllowanceType" AS ENUM ('HOUSING', 'TRANSPORTATION', 'PHONE', 'OTHER');
CREATE TYPE "BonusKind" AS ENUM ('BONUS', 'INCENTIVE', 'OVERTIME');

ALTER TABLE "Bonus" ADD COLUMN "kind" "BonusKind" NOT NULL DEFAULT 'BONUS';

CREATE TABLE "EmployeeAllowance" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "type" "AllowanceType" NOT NULL,
    "customName" TEXT,
    "amount" DOUBLE PRECISION NOT NULL,
    "details" TEXT,
    "effectiveFrom" TEXT NOT NULL,
    "endMonth" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeAllowance_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EmployeeAllowance_userId_idx" ON "EmployeeAllowance"("userId");

ALTER TABLE "EmployeeAllowance" ADD CONSTRAINT "EmployeeAllowance_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Sane values: amount >= 0 with at most 2 decimals; a custom name exactly for type OTHER; real "YYYY-MM" months; end not before start.
ALTER TABLE "EmployeeAllowance" ADD CONSTRAINT "EmployeeAllowance_values_check"
  CHECK (
    "amount" >= 0
    AND abs("amount" * 100 - round("amount" * 100)) < 0.000001
    AND (("type" = 'OTHER') = ("customName" IS NOT NULL))
    AND "effectiveFrom" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    AND ("endMonth" IS NULL OR ("endMonth" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND "endMonth" >= "effectiveFrom"))
  );
