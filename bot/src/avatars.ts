import { prisma } from "./db.js";
import { downloadDiscordFile, uploadAvatarCache } from "./storage.js";

/**
 * Extract the avatar hash from a Discord CDN avatar URL, e.g.
 * `https://cdn.discordapp.com/avatars/{userId}/{hash}.{ext}?size=128`
 * returns `{ hash: "a_3262...", animated: true }`.
 * Returns null for default embed avatars (`/embed/avatars/{n}.png`) and
 * anything that isn't a hash-addressed user avatar.
 */
export function parseAvatarHash(
  url: string | null | undefined
): { hash: string; animated: boolean } | null {
  if (!url) return null;
  const m = url.match(/\/avatars\/\d+\/([a-zA-Z0-9_]+)\.[a-zA-Z0-9]+(?:\?|$)/);
  if (!m) return null;
  return { hash: m[1], animated: m[1].startsWith("a_") };
}

/**
 * Cache a user's current Discord avatar image in MinIO (one row per user).
 *
 * - Skips when the cached row already holds the same hash with an image.
 * - Failed fetches are recorded (storageKey null + fetchError) and retried
 *   on a later run when the hash is seen again.
 * - Always downloads at size=128 so a reaction user (64px source URL) never
 *   becomes the only cached copy for message avatars (128px).
 */
export async function cacheAvatarForUser(
  userId: string,
  avatarUrl: string | null | undefined
): Promise<void> {
  const parsed = parseAvatarHash(avatarUrl);
  if (!parsed || !avatarUrl) return;

  const existing = await prisma.avatarCache.findUnique({
    where: { userId },
    select: { avatarHash: true, storageKey: true },
  });
  if (existing?.avatarHash === parsed.hash && existing.storageKey) return;

  const url = `${avatarUrl.split("?")[0]}?size=128`;

  try {
    const { buffer, contentType } = await downloadDiscordFile(url);
    const storageKey = await uploadAvatarCache(
      buffer,
      userId,
      parsed.hash,
      contentType
    );

    await prisma.avatarCache.upsert({
      where: { userId },
      create: {
        userId,
        avatarHash: parsed.hash,
        isAnimated: parsed.animated,
        storageKey,
        contentType,
      },
      update: {
        avatarHash: parsed.hash,
        isAnimated: parsed.animated,
        storageKey,
        contentType,
        fetchError: null,
      },
    });
  } catch (err) {
    console.warn(`[extract] Failed to cache avatar for user ${userId}:`, err);
    await prisma.avatarCache
      .upsert({
        where: { userId },
        create: {
          userId,
          avatarHash: parsed.hash,
          isAnimated: parsed.animated,
          storageKey: null,
          fetchError: err instanceof Error ? err.message : String(err),
        },
        update: {
          avatarHash: parsed.hash,
          isAnimated: parsed.animated,
          fetchError: err instanceof Error ? err.message : String(err),
        },
      })
      .catch(() => {});
  }
}
