-- Search (and the section reader) filter out hidden messages. Doing that by
-- loading every hidden message id into a `NOT IN (...)` list made each request
-- pay for an unbounded parameter list and silently dropped ids past the query's
-- `take` cap. A real relation lets the filter run as an index-backed join.
--
-- Nothing deletes Message rows, so CASCADE only ever fires for admin cleanup;
-- it matches the Attachment relation style.
-- AlterTable
ALTER TABLE "MessageContentOverride"
  ADD CONSTRAINT "MessageContentOverride_messageId_fkey"
  FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;
