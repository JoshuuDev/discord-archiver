-- CreateTable
CREATE TABLE "CharacterPreset" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "avatarKey" TEXT,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "CharacterPreset_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CharacterPreset_name_idx" ON "CharacterPreset"("name");

-- CreateIndex
CREATE INDEX "CharacterPreset_deletedAt_idx" ON "CharacterPreset"("deletedAt");

-- AlterTable
ALTER TABLE "SpeakerOverride" ADD COLUMN "characterPresetId" TEXT;

-- AlterTable
ALTER TABLE "CharacterSplit" ADD COLUMN "characterPresetId" TEXT;

-- CreateIndex
CREATE INDEX "SpeakerOverride_characterPresetId_idx" ON "SpeakerOverride"("characterPresetId");

-- CreateIndex
CREATE INDEX "CharacterSplit_characterPresetId_idx" ON "CharacterSplit"("characterPresetId");

-- AddForeignKey
ALTER TABLE "SpeakerOverride" ADD CONSTRAINT "SpeakerOverride_characterPresetId_fkey" FOREIGN KEY ("characterPresetId") REFERENCES "CharacterPreset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CharacterSplit" ADD CONSTRAINT "CharacterSplit_characterPresetId_fkey" FOREIGN KEY ("characterPresetId") REFERENCES "CharacterPreset"("id") ON DELETE SET NULL ON UPDATE CASCADE;
