ALTER TABLE "User" ADD COLUMN     "emailVerified" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "sessionVersion" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "Notice" ADD COLUMN     "readAt" TIMESTAMP(3);

CREATE TABLE "DemoState" (
    "id" TEXT NOT NULL,

    CONSTRAINT "DemoState_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AuthToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),

    CONSTRAINT "AuthToken_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MailJob" (
    "id" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "lastError" TEXT,

    CONSTRAINT "MailJob_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AuthToken_userId_kind_idx" ON "AuthToken"("userId", "kind");

CREATE INDEX "MailJob_sentAt_nextAttemptAt_idx" ON "MailJob"("sentAt", "nextAttemptAt");

CREATE INDEX "Team_ownerId_idx" ON "Team"("ownerId");

CREATE INDEX "Membership_teamId_idx" ON "Membership"("teamId");

CREATE INDEX "Application_teamId_status_idx" ON "Application"("teamId", "status");

CREATE INDEX "Application_userId_status_idx" ON "Application"("userId", "status");

CREATE INDEX "Notice_userId_createdAt_idx" ON "Notice"("userId", "createdAt");

ALTER TABLE "AuthToken" ADD CONSTRAINT "AuthToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
