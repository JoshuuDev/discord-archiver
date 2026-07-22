-- AlterTable
ALTER TABLE "CharacterPreset" ADD COLUMN "ownerId" TEXT;

-- CreateIndex
CREATE INDEX "CharacterPreset_ownerId_deletedAt_idx" ON "CharacterPreset"("ownerId", "deletedAt");

-- CreateIndex
CREATE INDEX "CharacterPreset_ownerId_name_idx" ON "CharacterPreset"("ownerId", "name");
