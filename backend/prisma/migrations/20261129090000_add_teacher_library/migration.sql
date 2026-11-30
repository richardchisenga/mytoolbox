ALTER TABLE "Note"
  ADD COLUMN "term" TEXT,
  ADD COLUMN "topic" TEXT,
  ADD COLUMN "documentType" TEXT NOT NULL DEFAULT 'notes',
  ADD COLUMN "curriculum" TEXT NOT NULL DEFAULT 'both',
  ADD COLUMN "sourceFileName" TEXT,
  ADD COLUMN "mimeType" TEXT,
  ADD COLUMN "fileSize" INTEGER,
  ADD COLUMN "fileData" BYTEA;

CREATE INDEX "Note_userId_subject_grade_term_idx"
  ON "Note"("userId", "subject", "grade", "term");
