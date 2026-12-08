-- Leave-salary payments as instalments (additive: one new table, nothing existing is changed).
-- Before: one cumulative paidAmount + one "latest" paymentDate on LeaveSalaryPayment, so paying the rest of a record in a later month
-- moved everything paid earlier into the later month in the Salary Summary. Now every payment is its own row with its own Dubai date;
-- "paid so far" and the month figures are derived from these rows. LeaveSalaryPayment.paidAmount / paymentDate stay (never dropped) as a
-- cache kept equal to sum(amount) / max(paidOn) of the instalments by the application, in the same transaction as every instalment change.
CREATE TABLE "LeaveSalaryInstalment" (
    "id" SERIAL NOT NULL,
    "paymentId" INTEGER NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "paidOn" TEXT NOT NULL,
    "note" TEXT,
    "createdById" INTEGER,
    "createdByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeaveSalaryInstalment_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "LeaveSalaryInstalment_paymentId_idx" ON "LeaveSalaryInstalment"("paymentId");
CREATE INDEX "LeaveSalaryInstalment_paidOn_idx" ON "LeaveSalaryInstalment"("paidOn");

ALTER TABLE "LeaveSalaryInstalment" ADD CONSTRAINT "LeaveSalaryInstalment_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "LeaveSalaryPayment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeaveSalaryInstalment" ADD CONSTRAINT "LeaveSalaryInstalment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A payment is a positive amount (at most 2 decimals) on a "YYYY-MM-DD" date.
ALTER TABLE "LeaveSalaryInstalment" ADD CONSTRAINT "LeaveSalaryInstalment_values_check"
  CHECK ("amount" > 0 AND "amount" <= 10000000 AND abs("amount" * 100 - round("amount" * 100)) < 0.000001 AND "paidOn" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$');

-- Records that already show something paid (none in production when this was written: the table was empty) become one instalment each,
-- on the payment date they had, so nothing already recorded is lost.
INSERT INTO "LeaveSalaryInstalment" ("paymentId", "amount", "paidOn", "note", "createdByName")
SELECT "id", "paidAmount", "paymentDate", 'Carried over from the payment record', 'system'
FROM "LeaveSalaryPayment"
WHERE "paidAmount" > 0 AND "paymentDate" IS NOT NULL;
