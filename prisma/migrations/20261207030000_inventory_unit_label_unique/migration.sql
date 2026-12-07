-- A custom unit's short label is unique ignoring case (Prisma cannot model an expression index), like its name.
-- Checked first on production: no two custom units share a label (there were none), so this cannot fail.
CREATE UNIQUE INDEX "InventoryUnit_shortLabel_lower_key" ON "InventoryUnit" (lower("shortLabel"));
