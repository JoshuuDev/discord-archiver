-- CreateEnum
CREATE TYPE "AppRole" AS ENUM ('USER', 'TRUSTED', 'DUNGEON_MASTER', 'ADMINISTRATOR');

-- CreateTable
CREATE TABLE "AppUser" (
    "id" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "displayName" TEXT,
    "avatarUrl" TEXT,
    "bannerUrl" TEXT,
    "role" "AppRole" NOT NULL DEFAULT 'USER',
    "settings" JSONB NOT NULL DEFAULT '{}',
    "firstSignInAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSignInAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AppUser_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RolePreset" (
    "id" TEXT NOT NULL,
    "discordUserId" TEXT NOT NULL,
    "role" "AppRole" NOT NULL,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "consumedAt" TIMESTAMP(3),

    CONSTRAINT "RolePreset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RoleChangeLog" (
    "id" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "fromRole" TEXT,
    "toRole" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RoleChangeLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SpeakerOverride" (
    "id" TEXT NOT NULL,
    "discordUserId" TEXT NOT NULL,
    "sectionId" TEXT,
    "nickname" TEXT,
    "avatarKey" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "SpeakerOverride_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CharacterSplit" (
    "id" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "discordUserId" TEXT NOT NULL,
    "startMessageId" TEXT NOT NULL,
    "endMessageId" TEXT NOT NULL,
    "nickname" TEXT NOT NULL,
    "avatarKey" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "CharacterSplit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EditEvent" (
    "id" TEXT NOT NULL,
    "sectionId" TEXT,
    "type" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "payloadBefore" JSONB,
    "payloadAfter" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SectionOverlayMeta" (
    "sectionId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SectionOverlayMeta_pkey" PRIMARY KEY ("sectionId")
);

-- CreateTable
CREATE TABLE "GlobalOverlayMeta" (
    "id" TEXT NOT NULL DEFAULT 'global',
    "version" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GlobalOverlayMeta_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AppUser_role_idx" ON "AppUser"("role");
CREATE INDEX "AppUser_username_idx" ON "AppUser"("username");

CREATE UNIQUE INDEX "RolePreset_discordUserId_key" ON "RolePreset"("discordUserId");
CREATE INDEX "RolePreset_revokedAt_idx" ON "RolePreset"("revokedAt");

CREATE INDEX "RoleChangeLog_targetId_createdAt_idx" ON "RoleChangeLog"("targetId", "createdAt");
CREATE INDEX "RoleChangeLog_createdAt_idx" ON "RoleChangeLog"("createdAt");

CREATE UNIQUE INDEX "SpeakerOverride_discordUserId_sectionId_key" ON "SpeakerOverride"("discordUserId", "sectionId");
CREATE INDEX "SpeakerOverride_sectionId_idx" ON "SpeakerOverride"("sectionId");
CREATE INDEX "SpeakerOverride_discordUserId_idx" ON "SpeakerOverride"("discordUserId");
CREATE INDEX "SpeakerOverride_deletedAt_idx" ON "SpeakerOverride"("deletedAt");

CREATE INDEX "CharacterSplit_sectionId_discordUserId_idx" ON "CharacterSplit"("sectionId", "discordUserId");
CREATE INDEX "CharacterSplit_sectionId_startMessageId_endMessageId_idx" ON "CharacterSplit"("sectionId", "startMessageId", "endMessageId");
CREATE INDEX "CharacterSplit_deletedAt_idx" ON "CharacterSplit"("deletedAt");

CREATE INDEX "EditEvent_createdAt_idx" ON "EditEvent"("createdAt");
CREATE INDEX "EditEvent_sectionId_createdAt_idx" ON "EditEvent"("sectionId", "createdAt");
CREATE INDEX "EditEvent_entityId_idx" ON "EditEvent"("entityId");

-- Drop legacy AdminUser if present (replaced by AppUser)
DROP TABLE IF EXISTS "AdminUser";
