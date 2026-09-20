-- AlterTable
ALTER TABLE "SpeakerOverride" ADD COLUMN "chapterId" TEXT;

-- CreateTable
CREATE TABLE "ChapterOverlayMeta" (
    "chapterId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChapterOverlayMeta_pkey" PRIMARY KEY ("chapterId")
);

-- CreateIndex
CREATE INDEX "SpeakerOverride_chapterId_idx" ON "SpeakerOverride"("chapterId");

-- CreateIndex
CREATE UNIQUE INDEX "SpeakerOverride_discordUserId_chapterId_key" ON "SpeakerOverride"("discordUserId", "chapterId");

-- Scope exclusivity: a row is section-scoped, campaign-scoped or global, never both ids.
-- (Hand-added; Prisma cannot express CHECK constraints in schema.prisma.)
ALTER TABLE "SpeakerOverride" ADD CONSTRAINT "SpeakerOverride_scope_exclusive" CHECK ("sectionId" IS NULL OR "chapterId" IS NULL);
