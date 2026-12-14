/**
 * One-off cleanup: remove duplicate image attachments within the same message.
 *
 * Preference order when keeping one of a group:
 *  1. Has storageKey
 *  2. Has contentHash
 *  3. Oldest createdAt
 *
 * Usage (from web/):
 *   npx tsx scripts/dedupe-attachments.ts           # dry-run
 *   npx tsx scripts/dedupe-attachments.ts --apply   # delete duplicates
 *   npx tsx scripts/dedupe-attachments.ts --section <id>
 */

import { Prisma, PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
const apply = process.argv.includes("--apply");
const sectionIdx = process.argv.indexOf("--section");
const sectionId = sectionIdx >= 0 ? process.argv[sectionIdx + 1] : null;

function groupKey(a: {
  contentHash: string | null;
  size: number;
  width: number | null;
  height: number | null;
  isImage: boolean;
  filename: string;
  discordUrl: string;
}): string | null {
  if (!a.isImage) return null;
  if (a.contentHash) return `h:${a.contentHash}`;
  if (a.width && a.height) return `d:${a.size}:${a.width}:${a.height}`;
  const base = a.filename.replace(/^[0-9a-f-]{36}/i, "").toLowerCase();
  return `f:${a.size}:${base}`;
}

async function main() {
  const where: Prisma.MessageWhereInput = { hasAttachments: true };
  if (sectionId) {
    where.sectionId = sectionId;
  }
  const messages = await prisma.message.findMany({
    where,
    select: {
      id: true,
      sectionId: true,
      attachments: {
        orderBy: { createdAt: "asc" },
      },
    },
  });

  let dupGroups = 0;
  let toDelete: string[] = [];

  for (const msg of messages) {
    const groups = new Map<string, typeof msg.attachments>();
    for (const att of msg.attachments) {
      const key = groupKey(att);
      if (!key) continue;
      const list = groups.get(key) || [];
      list.push(att);
      groups.set(key, list);
    }

    for (const [key, list] of groups) {
      if (list.length < 2) continue;
      dupGroups++;
      // Keep best
      const sorted = [...list].sort((a, b) => {
        const score = (x: (typeof list)[0]) =>
          (x.storageKey ? 4 : 0) + (x.contentHash ? 2 : 0) + (x.discordId ? 1 : 0);
        return score(b) - score(a);
      });
      const keep = sorted[0];
      const drop = sorted.slice(1);
      console.log(
        `message ${msg.id} key=${key}: keep ${keep.id} (${keep.filename}), drop ${drop.length}`
      );
      for (const d of drop) {
        console.log(`  - ${d.id} ${d.filename}`);
        toDelete.push(d.id);
      }
    }
  }

  console.log(`\nFound ${dupGroups} duplicate groups, ${toDelete.length} rows to delete.`);
  if (!apply) {
    console.log("Dry-run only. Pass --apply to delete.");
    return;
  }

  if (toDelete.length === 0) return;

  const result = await prisma.attachment.deleteMany({
    where: { id: { in: toDelete } },
  });
  console.log(`Deleted ${result.count} attachment rows.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
