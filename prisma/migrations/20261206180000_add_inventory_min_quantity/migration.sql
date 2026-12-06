-- Low-stock alert level per item (null = no alert)
ALTER TABLE "Inventory" ADD COLUMN "minQuantity" DOUBLE PRECISION;
