CREATE TYPE "ModeratorAccountStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'REVOKED');

CREATE TABLE "ModeratorProfile" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "status" "ModeratorAccountStatus" NOT NULL DEFAULT 'ACTIVE',
    "assignment" TEXT NOT NULL,
    "responsibilities" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "permissions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ModeratorProfile_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ModeratorInvitation" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "assignment" TEXT NOT NULL,
    "responsibilities" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "permissions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "tokenHash" TEXT NOT NULL,
    "status" "InvitationStatus" NOT NULL DEFAULT 'PENDING',
    "invitedById" UUID NOT NULL,
    "acceptedById" UUID,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ModeratorInvitation_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "Report" ADD COLUMN "assignedModeratorId" UUID;

CREATE UNIQUE INDEX "ModeratorProfile_userId_key" ON "ModeratorProfile"("userId");
CREATE INDEX "ModeratorProfile_status_createdAt_idx" ON "ModeratorProfile"("status", "createdAt");
CREATE UNIQUE INDEX "ModeratorInvitation_tokenHash_key" ON "ModeratorInvitation"("tokenHash");
CREATE UNIQUE INDEX "ModeratorInvitation_acceptedById_key" ON "ModeratorInvitation"("acceptedById");
CREATE INDEX "ModeratorInvitation_email_idx" ON "ModeratorInvitation"("email");
CREATE INDEX "ModeratorInvitation_status_idx" ON "ModeratorInvitation"("status");
CREATE INDEX "Report_assignedModeratorId_status_createdAt_idx" ON "Report"("assignedModeratorId", "status", "createdAt");

ALTER TABLE "ModeratorProfile" ADD CONSTRAINT "ModeratorProfile_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ModeratorInvitation" ADD CONSTRAINT "ModeratorInvitation_invitedById_fkey"
    FOREIGN KEY ("invitedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ModeratorInvitation" ADD CONSTRAINT "ModeratorInvitation_acceptedById_fkey"
    FOREIGN KEY ("acceptedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Report" ADD CONSTRAINT "Report_assignedModeratorId_fkey"
    FOREIGN KEY ("assignedModeratorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
