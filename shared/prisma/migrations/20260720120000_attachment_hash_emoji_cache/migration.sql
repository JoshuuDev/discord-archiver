-- AlterTable
ALTER TABLE "Attachment" ADD COLUMN     "discordId" TEXT,
ADD COLUMN     "contentHash" TEXT;

-- CreateIndex
CREATE INDEX "Attachment_contentHash_idx" ON "Attachment"("contentHash");

-- CreateIndex
CREATE UNIQUE INDEX "Attachment_messageId_discordId_key" ON "Attachment"("messageId", "discordId");

-- CreateTable
CREATE TABLE "EmojiCache" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "animated" BOOLEAN NOT NULL DEFAULT false,
    "storageKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmojiCache_pkey" PRIMARY KEY ("id")
);
