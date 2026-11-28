CREATE TABLE "PlannerDocument" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "title" TEXT NOT NULL DEFAULT 'Term Planning Document',
  "subject" TEXT NOT NULL DEFAULT '',
  "grade" TEXT NOT NULL DEFAULT '',
  "term" TEXT NOT NULL DEFAULT '',
  "year" TEXT NOT NULL DEFAULT '',
  "teacher" TEXT NOT NULL DEFAULT '',
  "school" TEXT NOT NULL DEFAULT '',
  "rows" JSONB NOT NULL DEFAULT '[]',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PlannerDocument_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PlannerDocument_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "PlannerDocument_userId_type_updatedAt_idx" ON "PlannerDocument"("userId", "type", "updatedAt");
