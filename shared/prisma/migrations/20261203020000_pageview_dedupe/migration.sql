-- PageView de-duplication.
--
-- logrotate's copytruncate copies the live access.log into access.log.1.gz,
-- so every line already ingested from the live file came back a second time
-- when that archive was ingested. Remove those copies (keep the oldest row),
-- then add a unique key so re-reading any log line is a no-op from now on.
--
-- Two rows are the same request when they share the exact timestamp (ms),
-- path, visitor hash, status and response duration. NULLS NOT DISTINCT
-- (Postgres 15+) makes missing visitorHash/durationMs compare equal, so
-- lines without them dedupe too. Ingest inserts with ON CONFLICT DO NOTHING.

-- DeleteDuplicates
DELETE FROM "PageView" p
USING "PageView" q
WHERE p."createdAt" = q."createdAt"
  AND p."path" = q."path"
  AND p."status" = q."status"
  AND p."visitorHash" IS NOT DISTINCT FROM q."visitorHash"
  AND p."durationMs" IS NOT DISTINCT FROM q."durationMs"
  AND p."id" > q."id";

-- CreateIndex
CREATE UNIQUE INDEX "PageView_request_key" ON "PageView"
  ("createdAt", "path", "visitorHash", "status", "durationMs") NULLS NOT DISTINCT;
