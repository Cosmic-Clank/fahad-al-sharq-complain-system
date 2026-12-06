-- Item groups: a tree for classifying inventory items (main groups -> subgroups -> ...).
-- Additive only: one new table and one nullable column. Inventory.category is untouched.

CREATE TABLE "ItemGroup" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "parentId" INTEGER,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ItemGroup_pkey" PRIMARY KEY ("id"),
    -- a group can never be its own parent (longer cycles are refused by the app)
    CONSTRAINT "ItemGroup_not_own_parent" CHECK ("parentId" IS NULL OR "parentId" <> "id")
);

CREATE INDEX "ItemGroup_parentId_idx" ON "ItemGroup"("parentId");

-- Sibling names are unique ignoring case (top-level groups share parent 0)
CREATE UNIQUE INDEX "ItemGroup_parent_name_key" ON "ItemGroup" (COALESCE("parentId", 0), lower("name"));

-- RESTRICT: a group that still has subgroups or items cannot be deleted
ALTER TABLE "ItemGroup" ADD CONSTRAINT "ItemGroup_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "ItemGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Inventory" ADD COLUMN "groupId" INTEGER;

CREATE INDEX "Inventory_groupId_idx" ON "Inventory"("groupId");

ALTER TABLE "Inventory" ADD CONSTRAINT "Inventory_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "ItemGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
