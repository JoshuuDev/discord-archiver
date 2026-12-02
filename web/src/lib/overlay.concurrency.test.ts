/**
 * Concurrency tests for overlay saves. Needs a migrated Postgres (DATABASE_URL);
 * it only touches rows keyed by a random `test-concurrency-…` id and removes
 * them at the end. It never bumps the shared global watermark.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import {
  bumpSectionVersion,
  OverlaySaveRejected,
  readOverlayVersion,
  withOverlayBump,
  type OverlayWatermark,
} from "./overlay";

const run = `test-concurrency-${randomUUID()}`;
const sectionA = `${run}-a`;
const sectionB = `${run}-b`;
const userId = `${run}-user`;
const otherUser = `${run}-user2`;
const wmA: OverlayWatermark = { scope: "section", sectionId: sectionA };
const wmB: OverlayWatermark = { scope: "section", sectionId: sectionB };
const N = 6;

async function main() {
  // ─── Same base version: exactly one save wins ─────────────────────────────
  // Also the first-ever bump for the section, so every request races to create
  // the version row; none may fail with a unique violation.
  const sameBase = await Promise.all(
    Array.from({ length: N }, () => bumpSectionVersion(sectionA, 0))
  );
  const winners = sameBase.filter((r) => r.ok);
  assert.equal(winners.length, 1, "exactly one save from the same base succeeds");
  assert.equal(winners[0].version, 1);
  for (const r of sameBase.filter((x) => !x.ok)) {
    assert.equal(r.version, 1, "losers are told the current version");
  }
  assert.equal(await readOverlayVersion(wmA), 1);

  // ─── No base version: every save goes through, each gets its own version ──
  const noBase = await Promise.all(
    Array.from({ length: N }, () => bumpSectionVersion(sectionA, null))
  );
  assert.ok(noBase.every((r) => r.ok));
  assert.deepEqual(
    noBase.map((r) => r.version).sort((a, b) => a - b),
    Array.from({ length: N }, (_, i) => i + 2)
  );
  const current = await readOverlayVersion(wmA);
  assert.equal(current, N + 1);

  // ─── A save refused after the bump leaves the version alone ───────────────
  await assert.rejects(
    withOverlayBump(wmA, current, async () => {
      throw new OverlaySaveRejected({ error: "Character preset not found" }, 400);
    }),
    (err) => err instanceof OverlaySaveRejected && err.status === 400
  );
  assert.equal(await readOverlayVersion(wmA), current, "rejected save not counted");

  // A save that fails with an unexpected error rolls back the same way.
  await assert.rejects(
    withOverlayBump(wmA, current, async () => {
      throw new Error("write failed");
    }),
    /write failed/
  );
  assert.equal(await readOverlayVersion(wmA), current, "failed save not counted");

  // Stale base: 409 body matches the routes' { error: "Conflict", version }.
  await assert.rejects(
    withOverlayBump(wmA, current - 1, async () => "unreachable"),
    (err) =>
      err instanceof OverlaySaveRejected &&
      err.status === 409 &&
      err.body.error === "Conflict" &&
      err.body.version === current
  );
  assert.equal(await readOverlayVersion(wmA), current);

  // Successful save: bump and write commit together.
  const saved = await withOverlayBump(wmA, current, async (_tx, version) => version);
  assert.equal(saved, current + 1);

  // ─── Concurrent saves of one person's override never duplicate it ─────────
  // Mirrors the speaker route: lock the scope's watermark, then find-or-create.
  const writers = await Promise.allSettled(
    Array.from({ length: N }, (_, i) =>
      withOverlayBump(wmB, null, async (tx) => {
        const existing = await tx.speakerOverride.findFirst({
          where: { discordUserId: userId, sectionId: null, chapterId: null },
        });
        return existing
          ? tx.speakerOverride.update({
              where: { id: existing.id },
              data: { nickname: `nick-${i}`, version: { increment: 1 } },
            })
          : tx.speakerOverride.create({
              data: {
                discordUserId: userId,
                nickname: `nick-${i}`,
                createdById: run,
                updatedById: run,
              },
            });
      })
    )
  );
  assert.ok(writers.every((w) => w.status === "fulfilled"), "no save errored");
  const rows = await prisma.speakerOverride.findMany({
    where: { discordUserId: userId },
  });
  assert.equal(rows.length, 1, "one global override row per person");
  assert.equal(rows[0].version, N);

  // ─── Database guard: one active global override per person ────────────────
  await prisma.speakerOverride.create({
    data: { discordUserId: otherUser, createdById: run, updatedById: run },
  });
  await assert.rejects(
    prisma.speakerOverride.create({
      data: { discordUserId: otherUser, createdById: run, updatedById: run },
    }),
    (err) =>
      err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002"
  );

  // A save whose write hits the guard reports a 409 conflict, not a 500.
  await assert.rejects(
    withOverlayBump(wmB, null, (tx) =>
      tx.speakerOverride.create({
        data: { discordUserId: otherUser, createdById: run, updatedById: run },
      })
    ),
    (err) => err instanceof OverlaySaveRejected && err.status === 409
  );
  // Soft-deleted global rows are outside the guard (older data may have them).
  await prisma.speakerOverride.create({
    data: {
      discordUserId: otherUser,
      createdById: run,
      updatedById: run,
      deletedAt: new Date(),
    },
  });

  console.log("overlay concurrency tests passed");
}

async function cleanup() {
  await prisma.speakerOverride.deleteMany({
    where: { discordUserId: { in: [userId, otherUser] } },
  });
  await prisma.sectionOverlayMeta.deleteMany({
    where: { sectionId: { in: [sectionA, sectionB] } },
  });
  await prisma.$disconnect();
}

main()
  .then(cleanup)
  .catch(async (err) => {
    await cleanup().catch(() => {});
    console.error(err);
    process.exit(1);
  });
