-- CreateTable
CREATE TABLE "CombineAction" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorId" TEXT,
    "actorName" TEXT,
    "originMode" TEXT NOT NULL,
    "originSectionId" TEXT,
    "originSectionName" TEXT,
    "originChannelId" TEXT,
    "originChannelName" TEXT,
    "guildId" TEXT,
    "guildName" TEXT,
    "sourceChannels" JSONB,
    "assigned" INTEGER NOT NULL DEFAULT 0,
    "sectionsTouched" INTEGER NOT NULL DEFAULT 0,
    "gapsFound" INTEGER NOT NULL DEFAULT 0,
    "detail" JSONB,
    "undoneAt" TIMESTAMP(3),
    "undoneBy" TEXT,

    CONSTRAINT "CombineAction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CombineActionMessage" (
    "actionId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "previousSectionId" TEXT,
    "targetSectionId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CombineActionMessage_pkey" PRIMARY KEY ("actionId","messageId")
);

-- CreateIndex
CREATE INDEX "CombineAction_createdAt_idx" ON "CombineAction"("createdAt");

-- CreateIndex
CREATE INDEX "CombineAction_originChannelId_idx" ON "CombineAction"("originChannelId");

-- CreateIndex
CREATE INDEX "CombineActionMessage_messageId_idx" ON "CombineActionMessage"("messageId");

-- CreateIndex
CREATE INDEX "CombineActionMessage_targetSectionId_idx" ON "CombineActionMessage"("targetSectionId");

-- AddForeignKey
ALTER TABLE "CombineActionMessage" ADD CONSTRAINT "CombineActionMessage_actionId_fkey" FOREIGN KEY ("actionId") REFERENCES "CombineAction"("id") ON DELETE CASCADE ON UPDATE CASCADE;
