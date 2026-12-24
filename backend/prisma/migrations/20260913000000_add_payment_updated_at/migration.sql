-- Add the timestamp used by Prisma to track Payment updates.
-- IF NOT EXISTS keeps this safe when the column was added manually earlier.
ALTER TABLE "Payment"
ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
