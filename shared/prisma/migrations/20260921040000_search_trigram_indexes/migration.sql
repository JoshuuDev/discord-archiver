-- Trigram indexes for archive search: keyword filters match substrings inside
-- message content, attachment filenames and author names, which a btree index
-- cannot serve. Without these the planner reads the whole Message table for
-- every search (a full table scan per keyword).
--
-- Created with IF NOT EXISTS because production pre-builds the same indexes
-- with CREATE INDEX CONCURRENTLY (outside a transaction, so the reader is never
-- write-locked); there the migration is a no-op, while fresh databases and CI
-- get the indexes here.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Message_content_trgm_idx" ON "Message" USING GIN (content gin_trgm_ops);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Attachment_filename_trgm_idx" ON "Attachment" USING GIN (filename gin_trgm_ops);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Message_authorUsername_trgm_idx" ON "Message" USING GIN ("authorUsername" gin_trgm_ops);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Message_authorDisplayName_trgm_idx" ON "Message" USING GIN ("authorDisplayName" gin_trgm_ops);
