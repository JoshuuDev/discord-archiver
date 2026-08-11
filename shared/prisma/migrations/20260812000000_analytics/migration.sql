-- CreateTable
CREATE TABLE "SearchEvent" (
    "id" SERIAL NOT NULL,
    "query" TEXT NOT NULL,
    "sectionId" TEXT,
    "resultCount" INTEGER NOT NULL,
    "userId" TEXT,
    "referer" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SearchEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SearchEvent_createdAt_idx" ON "SearchEvent"("createdAt");

-- CreateIndex
CREATE INDEX "SearchEvent_query_idx" ON "SearchEvent"("query");

-- CreateTable
CREATE TABLE "PageView" (
    "id" SERIAL NOT NULL,
    "path" TEXT NOT NULL,
    "routeType" TEXT NOT NULL,
    "sectionId" TEXT,
    "messageId" TEXT,
    "visitorHash" TEXT,
    "referer" TEXT,
    "isBot" BOOLEAN NOT NULL DEFAULT false,
    "status" INTEGER NOT NULL,
    "durationMs" DOUBLE PRECISION,
    "size" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PageView_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PageView_createdAt_idx" ON "PageView"("createdAt");

-- CreateIndex
CREATE INDEX "PageView_routeType_createdAt_idx" ON "PageView"("routeType", "createdAt");

-- CreateTable
CREATE TABLE "IngestState" (
    "fileName" TEXT NOT NULL,
    "byteOffset" BIGINT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IngestState_pkey" PRIMARY KEY ("fileName")
);
