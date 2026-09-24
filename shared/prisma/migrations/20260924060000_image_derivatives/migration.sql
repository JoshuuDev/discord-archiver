-- Derived image copies (reader thumbnails, GIF-as-MP4 videos and their posters).
-- Originals stay exactly where they are: reads resolve a derivative when one
-- exists and fall back to the original otherwise. Keeping the accounting in one
-- table also makes "how much did compression save" a single query.
-- No foreign keys: sourceKey is either an Attachment.id (archive table, never
-- deleted except by a force re-extract) or a MinIO key, and a dangling row is
-- harmless (the reader falls back to the original object).
-- CreateTable
CREATE TABLE "ImageDerivative" (
    "id" TEXT NOT NULL,
    "sourceKind" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "originalKey" TEXT,
    "format" TEXT NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "bytes" INTEGER NOT NULL,
    "originalBytes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ImageDerivative_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ImageDerivative_sourceKind_sourceKey_kind_key" ON "ImageDerivative"("sourceKind", "sourceKey", "kind");

-- CreateIndex
CREATE INDEX "ImageDerivative_sourceKind_sourceKey_idx" ON "ImageDerivative"("sourceKind", "sourceKey");

-- CreateIndex
CREATE INDEX "ImageDerivative_kind_idx" ON "ImageDerivative"("kind");
