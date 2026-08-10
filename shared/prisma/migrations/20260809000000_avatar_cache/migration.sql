-- CreateTable
CREATE TABLE "AvatarCache" (
    "userId" TEXT NOT NULL,
    "avatarHash" TEXT NOT NULL,
    "isAnimated" BOOLEAN NOT NULL DEFAULT false,
    "storageKey" TEXT,
    "contentType" TEXT,
    "fetchError" TEXT,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AvatarCache_pkey" PRIMARY KEY ("userId")
);
