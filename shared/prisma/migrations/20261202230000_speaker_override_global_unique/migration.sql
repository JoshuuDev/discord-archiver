-- Global speaker overrides (sectionId and chapterId both NULL) had no uniqueness
-- guarantee: Postgres treats NULLs as distinct, so the (discordUserId, sectionId)
-- and (discordUserId, chapterId) unique indexes never matched two global rows.
-- Two concurrent saves could create two active global overrides for one person.
-- (Hand-added; Prisma cannot express partial indexes in schema.prisma.)

-- Existing duplicates: keep the most recently updated active global row per
-- person and soft-delete the other active ones. Nothing is hard-deleted, so a
-- soft-deleted duplicate can still be restored from Recent Edits if wanted.
UPDATE "SpeakerOverride" AS s
SET "deletedAt" = NOW(), "version" = s."version" + 1, "updatedAt" = NOW()
FROM (
    SELECT "id",
           ROW_NUMBER() OVER (
               PARTITION BY "discordUserId"
               ORDER BY "updatedAt" DESC, "id" DESC
           ) AS rn
    FROM "SpeakerOverride"
    WHERE "sectionId" IS NULL AND "chapterId" IS NULL AND "deletedAt" IS NULL
) AS d
WHERE s."id" = d."id" AND d.rn > 1;

-- CreateIndex
CREATE UNIQUE INDEX "SpeakerOverride_discordUserId_global_key" ON "SpeakerOverride"("discordUserId") WHERE "sectionId" IS NULL AND "chapterId" IS NULL AND "deletedAt" IS NULL;
