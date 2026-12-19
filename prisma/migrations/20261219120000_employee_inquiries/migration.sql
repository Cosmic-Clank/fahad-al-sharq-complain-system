-- Employee inquiries and suggestions: technicians / the inventory manager write to ADMIN + HR_MANAGER.
-- Additive only: two new enum types, one new table with its indexes and foreign keys; nothing existing changes.

CREATE TYPE "EmployeeInquiryType" AS ENUM ('INQUIRY', 'SUGGESTION');

CREATE TYPE "EmployeeInquiryStatus" AS ENUM ('OPEN', 'ANSWERED', 'CLOSED');

CREATE TABLE "EmployeeInquiry" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "type" "EmployeeInquiryType" NOT NULL,
    "subject" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "status" "EmployeeInquiryStatus" NOT NULL DEFAULT 'OPEN',
    "reply" TEXT,
    "repliedById" INTEGER,
    "repliedByName" TEXT,
    "repliedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeInquiry_pkey" PRIMARY KEY ("id"),
    -- hand-written guards (Prisma can't model them): lengths match the form limits
    CONSTRAINT "EmployeeInquiry_subject_check" CHECK (char_length("subject") BETWEEN 1 AND 150),
    CONSTRAINT "EmployeeInquiry_message_check" CHECK (char_length("message") BETWEEN 1 AND 2000),
    CONSTRAINT "EmployeeInquiry_reply_check" CHECK ("reply" IS NULL OR char_length("reply") BETWEEN 1 AND 2000)
);

CREATE INDEX "EmployeeInquiry_userId_idx" ON "EmployeeInquiry"("userId");
CREATE INDEX "EmployeeInquiry_status_idx" ON "EmployeeInquiry"("status");
CREATE INDEX "EmployeeInquiry_createdAt_idx" ON "EmployeeInquiry"("createdAt");

ALTER TABLE "EmployeeInquiry" ADD CONSTRAINT "EmployeeInquiry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmployeeInquiry" ADD CONSTRAINT "EmployeeInquiry_repliedById_fkey" FOREIGN KEY ("repliedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
