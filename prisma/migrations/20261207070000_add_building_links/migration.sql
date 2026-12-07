-- Link complaints and inventory requests to their building by id (until now they only held the building's name as text,
-- so renaming a building split its history). Additive only: two nullable columns, their indexes and foreign keys.
-- Existing rows are NOT touched here; scripts/backfill-building-links.ts links old rows (only the new column).
-- ON DELETE RESTRICT: buildings are deactivated, never deleted; a delete of a building that still has records must fail
-- rather than silently unlink them.

ALTER TABLE "Complaint" ADD COLUMN "buildingId" INTEGER;
ALTER TABLE "InventoryRequest" ADD COLUMN "buildingId" INTEGER;

CREATE INDEX "Complaint_buildingId_idx" ON "Complaint"("buildingId");
CREATE INDEX "InventoryRequest_buildingId_idx" ON "InventoryRequest"("buildingId");

ALTER TABLE "Complaint" ADD CONSTRAINT "Complaint_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "Buildings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "InventoryRequest" ADD CONSTRAINT "InventoryRequest_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "Buildings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
