import { Client, GatewayIntentBits } from "discord.js";
import { config } from "./config.js";
import { prisma } from "./db.js";
import { cacheAvatarForUser } from "./avatars.js";

/**
 * One-shot backfill: cache the current Discord avatar for every user that
 * appears in the archive (message authors + reaction users).
 *
 * The cache is per-user and always holds the current avatar, so this refreshes
 * everyone — users whose stored CDN URL is dead (avatar changed, old hash 404s)
 * get their current avatar restored.
 *
 * Run (dev):   npm run backfill:avatars
 * Run (prod):  docker compose exec bot node dist/backfillAvatars.js
 */
async function main() {
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  await client.login(config.DISCORD_BOT_TOKEN);

  const rows = await prisma.$queryRaw<{ userId: string }[]>`
    SELECT DISTINCT "authorId" AS "userId" FROM "Message"
    UNION
    SELECT DISTINCT "userId" FROM "MessageReaction"
  `;

  console.log(`[backfill:avatars] ${rows.length} users to process`);

  let cached = 0;
  let fromStored = 0;
  let failed = 0;

  for (const { userId } of rows) {
    try {
      const user = await client.users.fetch(userId);
      await cacheAvatarForUser(userId, user.displayAvatarURL({ size: 128 }));
      cached++;
    } catch {
      // User not reachable via the API (e.g. left the guild) — try their
      // stored URL. cacheAvatarForUser records a fetchError row if that 404s.
      const stored = await prisma.message.findFirst({
        where: { authorId: userId, authorAvatarUrl: { not: null } },
        select: { authorAvatarUrl: true },
        orderBy: { createdAt: "desc" },
      });
      if (stored?.authorAvatarUrl) {
        await cacheAvatarForUser(userId, stored.authorAvatarUrl);
        fromStored++;
      } else {
        console.warn(
          `[backfill:avatars] No avatar source for user ${userId} — skipping`
        );
        failed++;
      }
    }
  }

  console.log(
    `[backfill:avatars] done — current avatar cached: ${cached}, from stored URL: ${fromStored}, failed: ${failed}`
  );

  await client.destroy();
  await prisma.$disconnect();
  process.exit(0);
}

main().catch(async (err) => {
  console.error("[backfill:avatars] failed:", err);
  await prisma.$disconnect();
  process.exit(1);
});
