-- The current Prisma Lesson model and lesson-generation API use this field.
-- The earlier migration dropped it, so restore it without touching existing lesson data.
ALTER TABLE "Lesson"
ADD COLUMN IF NOT EXISTS "subtopic" TEXT DEFAULT '';
