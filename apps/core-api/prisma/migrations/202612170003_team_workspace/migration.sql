ALTER TABLE "Team" ADD COLUMN "projectStatus" TEXT NOT NULL DEFAULT 'NOT_STARTED';
ALTER TABLE "Team" ADD CONSTRAINT "Team_projectStatus_check" CHECK ("projectStatus" IN ('NOT_STARTED', 'IN_PROGRESS', 'FINISHED'));
CREATE TABLE "TeamMessage" (
  "id" TEXT PRIMARY KEY,
  "teamId" TEXT NOT NULL REFERENCES "Team"("id") ON DELETE CASCADE,
  "authorId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "body" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "TeamMessage_teamId_createdAt_id_idx" ON "TeamMessage"("teamId", "createdAt", "id");
CREATE TABLE "TeamGoal" (
  "id" TEXT PRIMARY KEY,
  "teamId" TEXT NOT NULL REFERENCES "Team"("id") ON DELETE CASCADE,
  "title" TEXT NOT NULL,
  "completed" BOOLEAN NOT NULL DEFAULT false,
  "assigneeId" TEXT REFERENCES "User"("id") ON DELETE SET NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "TeamGoal_teamId_createdAt_idx" ON "TeamGoal"("teamId", "createdAt");
CREATE INDEX "TeamGoal_assigneeId_idx" ON "TeamGoal"("assigneeId");
