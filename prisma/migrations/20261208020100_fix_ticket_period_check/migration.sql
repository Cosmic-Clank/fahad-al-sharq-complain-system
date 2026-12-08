-- Tightens the CHECK added in 20261208020000_add_ticket_period: a half-filled pair (start without end) evaluated to NULL
-- and therefore passed. Both branches are now explicit. Touches no row (no existing ticket has a period at this point).
ALTER TABLE "AirlineTicket" DROP CONSTRAINT "AirlineTicket_period_check";
ALTER TABLE "AirlineTicket" ADD CONSTRAINT "AirlineTicket_period_check"
  CHECK (
    ("periodStartYear" IS NULL AND "periodEndYear" IS NULL)
    OR (
      "periodStartYear" IS NOT NULL AND "periodEndYear" IS NOT NULL
      AND "periodStartYear" BETWEEN 2000 AND 2100
      AND "periodEndYear" >= "periodStartYear"
      AND "periodEndYear" <= "periodStartYear" + 5
    )
  );
