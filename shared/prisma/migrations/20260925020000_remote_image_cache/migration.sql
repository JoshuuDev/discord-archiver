-- Copies of images a message only *links* to: a URL pasted into the text, or the
-- image Discord puts in an embed card. Attachments are not here — those are
-- downloaded at extraction and recorded as Attachment rows. This table exists
-- because the linked URL points at the original host, and that host deletes the
-- file: once it is gone the reader has nothing to show unless the bytes were
-- copied here first.
-- `url` is the canonical form of the URL (expiry/signature and resizing params
-- stripped) so the same file linked twice with different tokens is one row.
-- No foreign key to Message on purpose: one image can be linked from several
-- messages, and a dangling row is harmless (the reader keeps the original URL).
-- CreateTable
CREATE TABLE "RemoteImage" (
    "id" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "storageKey" TEXT,
    "contentType" TEXT,
    "bytes" INTEGER,
    "origin" TEXT NOT NULL DEFAULT 'extract',
    "fetchError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RemoteImage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RemoteImage_url_key" ON "RemoteImage"("url");

-- CreateIndex
CREATE INDEX "RemoteImage_storageKey_idx" ON "RemoteImage"("storageKey");
