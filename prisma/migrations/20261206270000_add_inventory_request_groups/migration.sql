-- Inventory request groups: several items requested together for the same building/flat.
-- Additive only: one new table and one nullable column; existing requests keep groupId NULL
-- and behave exactly as before. Status of a group is derived from its lines (not stored).

CREATE TABLE "InventoryRequestGroup" (
    "id" SERIAL NOT NULL,
    "employeeId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InventoryRequestGroup_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "InventoryRequestGroup_employeeId_idx" ON "InventoryRequestGroup"("employeeId");

ALTER TABLE "InventoryRequestGroup" ADD CONSTRAINT "InventoryRequestGroup_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "InventoryRequest" ADD COLUMN "groupId" INTEGER;

CREATE INDEX "InventoryRequest_groupId_idx" ON "InventoryRequest"("groupId");

-- SET NULL: deleting a group record never deletes the per-item requests
ALTER TABLE "InventoryRequest" ADD CONSTRAINT "InventoryRequest_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "InventoryRequestGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;
