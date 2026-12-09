-- Additive: remembers when a signed leave request was edited after it was signed (type or dates changed).
ALTER TABLE "LeaveRequest" ADD COLUMN "editedAfterSigningAt" TIMESTAMP(3),
ADD COLUMN "editedAfterSigningBy" TEXT,
ADD COLUMN "signedContent" TEXT;
