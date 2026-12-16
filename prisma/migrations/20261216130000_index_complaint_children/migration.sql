-- Indexes on the per-complaint child tables (Postgres does not index foreign keys by itself).
-- Additive only; IF NOT EXISTS so a re-run is harmless. Names follow Prisma's default (<Model>_<field>_idx).
CREATE INDEX IF NOT EXISTS "WorkTimes_complaintId_idx" ON "WorkTimes"("complaintId");
CREATE INDEX IF NOT EXISTS "ComplaintResponse_complaintId_idx" ON "ComplaintResponse"("complaintId");
CREATE INDEX IF NOT EXISTS "ComplaintInventoryUsage_complaintId_idx" ON "ComplaintInventoryUsage"("complaintId");
