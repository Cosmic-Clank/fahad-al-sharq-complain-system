-- Job title on the HR profile (additive; no existing row is updated, nothing is backfilled).
-- Nullable: empty = not set. The CHECK mirrors the app rules: trimmed, 1-100 characters when present.
ALTER TABLE "EmployeeProfile" ADD COLUMN "jobTitle" TEXT;

ALTER TABLE "EmployeeProfile" ADD CONSTRAINT "EmployeeProfile_jobTitle_check" CHECK ("jobTitle" IS NULL OR (char_length("jobTitle") BETWEEN 1 AND 100 AND "jobTitle" = btrim("jobTitle")));
