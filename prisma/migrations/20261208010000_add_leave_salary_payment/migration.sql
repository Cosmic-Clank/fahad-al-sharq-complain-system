-- Leave-salary records (additive: a new table, nothing existing is touched).
-- One row per employee per entitlement year. Status is derived in code from paidAmount vs amount + arrearsAmount.
-- Money is AED with 2 decimals; paymentDate is a Dubai-local "YYYY-MM-DD" string, NULL while nothing has been paid.
CREATE TABLE "LeaveSalaryPayment" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "entitlementYear" INTEGER NOT NULL,
    "leaveDays" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "basicSalary" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "dailyRate" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "amount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "arrearsDays" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "arrearsAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "paidAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "paymentDate" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeaveSalaryPayment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LeaveSalaryPayment_userId_entitlementYear_key" ON "LeaveSalaryPayment"("userId", "entitlementYear");
CREATE INDEX "LeaveSalaryPayment_entitlementYear_idx" ON "LeaveSalaryPayment"("entitlementYear");

ALTER TABLE "LeaveSalaryPayment" ADD CONSTRAINT "LeaveSalaryPayment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Sane values: no negatives; a payment date only together with a payment; never paid more than is due.
ALTER TABLE "LeaveSalaryPayment" ADD CONSTRAINT "LeaveSalaryPayment_values_check"
  CHECK (
    "leaveDays" >= 0 AND "basicSalary" >= 0 AND "dailyRate" >= 0 AND "amount" >= 0
    AND "arrearsDays" >= 0 AND "arrearsAmount" >= 0 AND "paidAmount" >= 0
    AND ("paidAmount" > 0) = ("paymentDate" IS NOT NULL)
    AND "paidAmount" <= "amount" + "arrearsAmount" + 0.005
  );
