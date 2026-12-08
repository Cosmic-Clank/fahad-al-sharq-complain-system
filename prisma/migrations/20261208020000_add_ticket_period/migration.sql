-- Airline ticket entitlement period, e.g. 2026-2027 (additive: two nullable columns, no existing row is touched).
-- Old tickets keep NULL/NULL and show "—" until someone edits them; the app requires the pair on every new or edited ticket.
ALTER TABLE "AirlineTicket" ADD COLUMN "periodStartYear" INTEGER;
ALTER TABLE "AirlineTicket" ADD COLUMN "periodEndYear" INTEGER;

-- Both or neither; start 2000-2100; end is the start year or up to 5 years later.
ALTER TABLE "AirlineTicket" ADD CONSTRAINT "AirlineTicket_period_check"
  CHECK (
    ("periodStartYear" IS NULL AND "periodEndYear" IS NULL)
    OR ("periodStartYear" BETWEEN 2000 AND 2100 AND "periodEndYear" >= "periodStartYear" AND "periodEndYear" <= "periodStartYear" + 5)
  );
