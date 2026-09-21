import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { tokenVariants } from "./searchQuery";

/**
 * Resolve name tokens to ids for from:, mentions: and character:.
 *
 * Matching is case-insensitive substring on username AND display name with '_'
 * treated as a space, so `from:Alice_Angel` finds "Alice Angel". Results are
 * cached briefly: an archive with a few dozen authors only needs this a few
 * times a minute, and unresolved tokens are reported back to the client so the
 * UI can say "no author named …" instead of showing an empty list.
 */

const TTL_MS = 60_000;
const MAX_MATCHES = 200;
const MAX_CACHE_ENTRIES = 500;

const cache = new Map<string, { at: number; ids: string[] }>();

async function cachedIds(
  key: string,
  run: () => Promise<string[]>
): Promise<string[]> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.ids;
  const ids = await run();
  cache.delete(key);
  cache.set(key, { at: Date.now(), ids });
  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next();
    if (oldest.done) break;
    cache.delete(oldest.value);
  }
  return ids;
}

const isSnowflake = (token: string) => /^\d{5,}$/.test(token);
const isPresetId = (token: string) => /^c[a-z0-9]{20,}$/i.test(token);

export type ResolvedTokens = { ids: string[]; unresolved: string[] };

/** Resolve from: / mentions: tokens (username, display name, or snowflake). */
export async function resolveUserTokens(tokens: string[]): Promise<ResolvedTokens> {
  const ids = new Set<string>();
  const unresolved: string[] = [];

  for (const token of tokens) {
    if (isSnowflake(token)) {
      ids.add(token);
      continue;
    }
    const found = await cachedIds(`user:${token.toLowerCase()}`, async () => {
      const conditions = tokenVariants(token).flatMap((v) => [
        Prisma.sql`"authorUsername" ILIKE ${`%${v}%`}`,
        Prisma.sql`"authorDisplayName" ILIKE ${`%${v}%`}`,
      ]);
      const rows = await prisma.$queryRaw<{ authorId: string }[]>(Prisma.sql`
        SELECT DISTINCT "authorId" FROM "Message"
        WHERE ${Prisma.join(conditions, " OR ")}
        LIMIT ${MAX_MATCHES}`);
      return rows.map((r) => r.authorId);
    });
    if (found.length === 0) unresolved.push(token);
    for (const id of found) ids.add(id);
  }

  return { ids: [...ids], unresolved };
}

/** Resolve character: / preset: tokens (preset name or preset id). */
export async function resolvePresetTokens(tokens: string[]): Promise<ResolvedTokens> {
  const ids = new Set<string>();
  const unresolved: string[] = [];

  for (const token of tokens) {
    if (isPresetId(token)) {
      ids.add(token);
      continue;
    }
    const found = await cachedIds(`preset:${token.toLowerCase()}`, async () => {
      const rows = await prisma.characterPreset.findMany({
        where: {
          deletedAt: null,
          OR: tokenVariants(token).map((v) => ({
            name: { contains: v, mode: "insensitive" as const },
          })),
        },
        select: { id: true },
        take: MAX_MATCHES,
      });
      return rows.map((r) => r.id);
    });
    if (found.length === 0) unresolved.push(token);
    for (const id of found) ids.add(id);
  }

  return { ids: [...ids], unresolved };
}
