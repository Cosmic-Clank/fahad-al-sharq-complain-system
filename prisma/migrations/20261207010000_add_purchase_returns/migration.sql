-- Purchase returns: goods received on a purchase order and sent back to the supplier.
-- Additive only: one new enum value, two new tables, one new column on PurchaseOrderItem and one
-- nullable column on InventoryTransaction; nothing existing is changed or rewritten.

-- New transaction type (shown in Restock Costs as a negative row)
ALTER TYPE "TransactionType" ADD VALUE IF NOT EXISTS 'PURCHASE_RETURN';

CREATE TABLE "PurchaseReturn" (
    "id" SERIAL NOT NULL,
    "purchaseOrderId" INTEGER NOT NULL,
    "returnDate" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "creditNotePath" TEXT,
    "recordedByName" TEXT NOT NULL,
    "voidedAt" TIMESTAMP(3),
    "voidedByName" TEXT,
    "voidReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PurchaseReturn_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PurchaseReturnItem" (
    "id" SERIAL NOT NULL,
    "returnId" INTEGER NOT NULL,
    "purchaseOrderItemId" INTEGER,
    "sourceTransactionId" INTEGER,
    "inventoryId" INTEGER,
    "itemName" TEXT NOT NULL,
    "itemCode" TEXT,
    "unit" "Unit" NOT NULL DEFAULT 'PIECES',
    "quantity" DOUBLE PRECISION NOT NULL,
    "cost" DOUBLE PRECISION NOT NULL,
    "vatRate" DOUBLE PRECISION,
    "vatAmount" DOUBLE PRECISION,

    CONSTRAINT "PurchaseReturnItem_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "PurchaseOrderItem" ADD COLUMN "quantityReturned" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "InventoryTransaction" ADD COLUMN "purchaseReturnId" INTEGER;

CREATE INDEX "PurchaseReturn_purchaseOrderId_idx" ON "PurchaseReturn"("purchaseOrderId");
CREATE INDEX "PurchaseReturn_returnDate_idx" ON "PurchaseReturn"("returnDate");
CREATE INDEX "PurchaseReturnItem_returnId_idx" ON "PurchaseReturnItem"("returnId");
CREATE INDEX "PurchaseReturnItem_sourceTransactionId_idx" ON "PurchaseReturnItem"("sourceTransactionId");
CREATE INDEX "PurchaseReturnItem_purchaseOrderItemId_idx" ON "PurchaseReturnItem"("purchaseOrderItemId");
CREATE INDEX "InventoryTransaction_purchaseReturnId_idx" ON "InventoryTransaction"("purchaseReturnId");

ALTER TABLE "PurchaseReturn" ADD CONSTRAINT "PurchaseReturn_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PurchaseReturnItem" ADD CONSTRAINT "PurchaseReturnItem_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "PurchaseReturn"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PurchaseReturnItem" ADD CONSTRAINT "PurchaseReturnItem_purchaseOrderItemId_fkey" FOREIGN KEY ("purchaseOrderItemId") REFERENCES "PurchaseOrderItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PurchaseReturnItem" ADD CONSTRAINT "PurchaseReturnItem_sourceTransactionId_fkey" FOREIGN KEY ("sourceTransactionId") REFERENCES "InventoryTransaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PurchaseReturnItem" ADD CONSTRAINT "PurchaseReturnItem_inventoryId_fkey" FOREIGN KEY ("inventoryId") REFERENCES "Inventory"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "InventoryTransaction" ADD CONSTRAINT "InventoryTransaction_purchaseReturnId_fkey" FOREIGN KEY ("purchaseReturnId") REFERENCES "PurchaseReturn"("id") ON DELETE SET NULL ON UPDATE CASCADE;
