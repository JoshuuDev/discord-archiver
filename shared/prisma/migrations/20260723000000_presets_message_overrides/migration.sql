-- AlterTable
ALTER TABLE "CharacterPreset" ADD COLUMN "pinned" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "CharacterPresetUsage" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "presetId" TEXT NOT NULL,
    "useCount" INTEGER NOT NULL DEFAULT 0,
    "lastUsedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CharacterPresetUsage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageContentOverride" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "sectionId" TEXT,
    "hidden" BOOLEAN NOT NULL DEFAULT false,
    "content" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "MessageContentOverride_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CharacterPreset_pinned_idx" ON "CharacterPreset"("pinned");

-- CreateIndex
CREATE INDEX "CharacterPresetUsage_userId_lastUsedAt_idx" ON "CharacterPresetUsage"("userId", "lastUsedAt");

-- CreateIndex
CREATE INDEX "CharacterPresetUsage_userId_useCount_idx" ON "CharacterPresetUsage"("userId", "useCount");

-- CreateIndex
CREATE INDEX "CharacterPresetUsage_presetId_idx" ON "CharacterPresetUsage"("presetId");

-- CreateIndex
CREATE UNIQUE INDEX "CharacterPresetUsage_userId_presetId_key" ON "CharacterPresetUsage"("userId", "presetId");

-- CreateIndex
CREATE UNIQUE INDEX "MessageContentOverride_messageId_key" ON "MessageContentOverride"("messageId");

-- CreateIndex
CREATE INDEX "MessageContentOverride_sectionId_idx" ON "MessageContentOverride"("sectionId");

-- CreateIndex
CREATE INDEX "MessageContentOverride_hidden_idx" ON "MessageContentOverride"("hidden");

-- CreateIndex
CREATE INDEX "MessageContentOverride_deletedAt_idx" ON "MessageContentOverride"("deletedAt");

-- AddForeignKey
ALTER TABLE "CharacterPresetUsage" ADD CONSTRAINT "CharacterPresetUsage_presetId_fkey" FOREIGN KEY ("presetId") REFERENCES "CharacterPreset"("id") ON DELETE CASCADE ON UPDATE CASCADE;
