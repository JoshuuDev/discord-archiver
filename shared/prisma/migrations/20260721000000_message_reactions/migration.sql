-- CreateTable
CREATE TABLE "MessageReaction" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "emojiKey" TEXT NOT NULL,
    "emojiName" TEXT NOT NULL,
    "emojiId" TEXT,
    "emojiAnimated" BOOLEAN NOT NULL DEFAULT false,
    "userId" TEXT NOT NULL,
    "username" TEXT,
    "globalName" TEXT,
    "avatarUrl" TEXT,
    "bot" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessageReaction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MessageReaction_messageId_idx" ON "MessageReaction"("messageId");

-- CreateIndex
CREATE INDEX "MessageReaction_userId_idx" ON "MessageReaction"("userId");

-- CreateIndex
CREATE INDEX "MessageReaction_messageId_emojiKey_idx" ON "MessageReaction"("messageId", "emojiKey");

-- CreateIndex
CREATE UNIQUE INDEX "MessageReaction_messageId_emojiKey_userId_key" ON "MessageReaction"("messageId", "emojiKey", "userId");

-- AddForeignKey
ALTER TABLE "MessageReaction" ADD CONSTRAINT "MessageReaction_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;
