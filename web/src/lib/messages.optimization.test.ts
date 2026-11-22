/**
 * Guards for the reader optimizations: what leaves the server, which messages a
 * role may see, how a derived image reaches the DTO, and that an oversized
 * upload still fits the site's limits.
 *
 * The DB-backed blocks at the end skip with a note before the image backfill
 * has run — they are the check that the reader really serves the small copy
 * while `url` still points at the original.
 *
 * Run with env sourced (see web/AGENTS.md):
 *   set -a; source ../.env; set +a
 *   export DATABASE_URL="postgresql://discord:***@127.0.0.1:5432/discord_archive"
 *   npm run test:optimize
 */
import { prisma } from "@/lib/db";
import { mapMessagesToDto, projectRawForClient } from "./messages";
import { visibleMessageWhere } from "./messageVisibility";
import { collectAttachmentDerivatives } from "./imageDerivatives";
import { compressImageWithinLimits } from "./imageCompress";

let passed = 0;
let failed = 0;
let skipped = 0;

function assert(cond: boolean, msg: string) {
  if (cond) {
    passed++;
    console.log(`  ✓ ${msg}`);
  } else {
    failed++;
    console.error(`  ✗ ${msg}`);
  }
}

function skip(msg: string) {
  skipped++;
  console.log(`  – ${msg} (skipped)`);
}

function assertEqual<T>(actual: T, expected: T, msg: string) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) {
    console.error(`    expected ${JSON.stringify(expected)}`);
    console.error(`    got      ${JSON.stringify(actual)}`);
  }
  assert(ok, msg);
}

/** A raw snapshot shaped like the extractor's, with fields the client ignores. */
const FULL_RAW = {
  id: "1",
  content: "hello",
  author: { id: "9", username: "someone", bot: false, avatar: "abc" },
  member: { nick: "nick", roles: ["1", "2"] },
  attachments: [{ id: "1", url: "https://cdn.discordapp.com/x.png" }],
  embeds: [{ title: "an embed" }],
  stickers: [{ id: "1", name: "wave", url: "https://cdn.discordapp.com/s.png" }],
  messageSnapshots: [{ message: { content: "forwarded" } }],
  interaction: { name: "roll", user: { id: "5" } },
  interactionMetadata: { name: "roll" },
  mentions: { users: { "5": "someone" } },
  reactions: [{ emoji: { name: "👍" } }],
  components: [{ type: 1 }],
  position: 12,
  tts: false,
  pinned: false,
};

/** A large, photo-like PNG (gradients compress poorly, like a real screenshot). */
async function makeTestPng(): Promise<Buffer> {
  const sharp = (await import("sharp")).default;
  const width = 1600;
  const height = 1200;
  const px = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      px[i] = (x * 37 + y * 11) % 256;
      px[i + 1] = (x * 13 + y * 29) % 256;
      px[i + 2] = (x * 7 + y * 53) % 256;
    }
  }
  return sharp(px, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
}

async function testRawProjection() {
  console.log("projectRawForClient");
  assertEqual(
    Object.keys(projectRawForClient(FULL_RAW)).sort(),
    [
      "embeds",
      "interaction",
      "interactionMetadata",
      "messageSnapshots",
      "stickers",
    ],
    "keeps exactly the five fields the client reads"
  );
  assertEqual(projectRawForClient(null), {}, "null becomes an empty object");
  assertEqual(projectRawForClient([1, 2]), {}, "an array becomes an empty object");
  assertEqual(projectRawForClient("text"), {}, "a string becomes an empty object");
  assertEqual(
    projectRawForClient({ embeds: [] }).embeds,
    [],
    "keeps an empty array rather than dropping the key"
  );
  assert(
    JSON.stringify(projectRawForClient(FULL_RAW)).length <
      JSON.stringify(FULL_RAW).length / 2,
    "drops more than half the bytes on a realistic snapshot"
  );
}

async function testVisibility() {
  console.log("visibleMessageWhere");
  assertEqual(visibleMessageWhere("ADMINISTRATOR"), {}, "an admin carries no guard");
  assertEqual(
    JSON.stringify(visibleMessageWhere(null)),
    JSON.stringify(visibleMessageWhere("USER")),
    "a logged-out reader and a plain user are filtered the same way"
  );
  for (const role of [null, "USER", "TRUSTED"] as const) {
    const where = visibleMessageWhere(role);
    assert(
      Array.isArray(where.AND) && where.AND.length === 1,
      `${role ?? "no role"} uses AND, so paging ORs cannot replace the guard`
    );
    assert(
      JSON.stringify(where).includes("contentOverride"),
      `${role ?? "no role"} filters on the override relation, not a list of ids`
    );
  }
}

async function testDerivativeMapping() {
  console.log("collectAttachmentDerivatives");
  const views = collectAttachmentDerivatives([
    {
      sourceKey: "att1",
      kind: "thumb",
      storageKey: "messages/1/derived-thumb-a.webp",
      width: 1040,
      height: 585,
    },
    {
      sourceKey: "att2",
      kind: "video",
      storageKey: "messages/2/derived-video-a.mp4",
      width: 720,
      height: 405,
    },
    {
      sourceKey: "att2",
      kind: "poster",
      storageKey: "messages/2/derived-poster-a.webp",
      width: 720,
      height: 405,
    },
  ]);
  assertEqual(
    views.get("att1")?.thumbUrl?.endsWith("/attachments/messages/1/derived-thumb-a.webp"),
    true,
    "a thumb becomes the attachment's thumbnail URL"
  );
  assertEqual(views.get("att1")?.videoUrl, null, "a still image has no video");
  assertEqual(
    views.get("att2")?.videoUrl?.endsWith("/derived-video-a.mp4"),
    true,
    "a video derivative is exposed as a URL"
  );
  assertEqual(
    views.get("att2")?.posterUrl?.endsWith("/derived-poster-a.webp"),
    true,
    "the poster rides along with the video"
  );
}

async function testCompression() {
  console.log("compressImageWithinLimits (real encode)");
  const png = await makeTestPng();
  const fitted = await compressImageWithinLimits(png, {
    maxBytes: 5 * 1024 * 1024,
    maxDimension: 128,
  });
  assert(fitted.bytes <= 5 * 1024 * 1024, "the result is inside the byte limit");
  assert(
    Math.max(fitted.width, fitted.height) <= 128,
    `the result is inside the dimension limit (${fitted.width}x${fitted.height})`
  );
  assert(fitted.bytes < png.length / 10, "a big PNG gets much smaller");
  assertEqual(fitted.contentType, "image/webp", "the copy is WebP");
  assert(fitted.resized, "a resize is reported as one");

  const tight = await compressImageWithinLimits(png, {
    maxBytes: 16 * 1024,
    maxDimension: 512,
  });
  assert(tight.bytes <= 16 * 1024, "a tight byte limit is met by quality/size steps");
  assert(
    tight.bytes < fitted.bytes * 10 || tight.width < fitted.width,
    "meeting a tight limit shrinks quality or size rather than nothing"
  );
}

async function testHiddenMessages() {
  console.log("hidden messages in a real section (DB)");
  const hiddenRows = await prisma.messageContentOverride.findMany({
    where: { hidden: true, deletedAt: null },
    select: { messageId: true },
  });
  const hiddenIds = hiddenRows.map((r) => r.messageId);
  if (hiddenIds.length === 0) {
    skip("no hidden messages in this archive");
    return;
  }
  const hiddenId = hiddenIds[0];
  const subject = await prisma.message.findUnique({
    where: { id: hiddenId },
    select: { sectionId: true },
  });
  if (!subject?.sectionId) {
    skip("the hidden message has no section");
    return;
  }
  const sectionId = subject.sectionId;
  const served = (
    await prisma.message.findMany({
      where: { sectionId, ...visibleMessageWhere("USER") },
      select: { id: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    })
  ).map((r) => r.id);
  const legacy = (
    await prisma.message.findMany({
      where: { sectionId, id: { notIn: hiddenIds } },
      select: { id: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    })
  ).map((r) => r.id);

  assertEqual(
    served.includes(hiddenId),
    false,
    "a hidden message is not served to a reader"
  );
  assertEqual(
    served,
    legacy,
    `the relation filter serves the same ${served.length} messages as the old id list`
  );
  const adminRows = await prisma.message.findMany({
    where: { sectionId, ...visibleMessageWhere("ADMINISTRATOR") },
    select: { id: true },
  });
  assert(
    adminRows.some((r) => hiddenIds.includes(r.id)),
    "an admin still receives the hidden message"
  );
}

async function testAttachmentDtos() {
  console.log("attachment DTOs against real derivatives (DB)");
  const derivativeCount = await prisma.imageDerivative.count({
    where: { sourceKind: "attachment" },
  });
  if (derivativeCount === 0) {
    skip("the image backfill has not run yet");
    return;
  }

  const withThumb = await prisma.imageDerivative.findFirst({
    where: { sourceKind: "attachment", kind: "thumb" },
    select: { sourceKey: true },
    orderBy: { originalBytes: "desc" },
  });
  const attachment = withThumb?.sourceKey
    ? await prisma.attachment.findUnique({
        where: { id: withThumb.sourceKey },
        select: { id: true, messageId: true },
      })
    : null;
  if (!attachment) {
    skip("no attachment with a thumbnail");
  } else {
    const rows = await prisma.message.findMany({
      where: { id: attachment.messageId },
      include: {
        attachments: true,
        channel: { select: { id: true, name: true, guildId: true } },
      },
    });
    const dto = (await mapMessagesToDto(rows, rows[0]?.sectionId ?? "", null))
      .flatMap((m) => m.attachments)
      .find((a) => a.id === attachment.id);
    if (!dto) {
      skip("the attachment is on a message that maps to no DTO");
    } else {
      assert(
        Boolean(dto.displayUrl) && dto.displayUrl !== dto.url,
        "the grid serves the small copy"
      );
      assert(
        dto.displayUrl.includes("derived-thumb-"),
        "the grid URL is the thumbnail object"
      );
      assert(
        dto.url.includes("/attachments/") && !dto.url.includes("derived-"),
        "the original URL is still carried for the lightbox"
      );
      assertEqual(dto.videoUrl, null, "a still image is not given a looping video");
    }
  }

  const withVideo = await prisma.imageDerivative.findFirst({
    where: { sourceKind: "attachment", kind: "video" },
    select: { sourceKey: true },
  });
  if (!withVideo) {
    skip("no animated image has been converted yet");
    return;
  }
  const gifAttachment = await prisma.attachment.findUnique({
    where: { id: withVideo.sourceKey },
    select: { id: true, messageId: true },
  });
  if (!gifAttachment) {
    skip("the converted attachment no longer exists");
    return;
  }
  const rows = await prisma.message.findMany({
    where: { id: gifAttachment.messageId },
    include: {
      attachments: true,
      channel: { select: { id: true, name: true, guildId: true } },
    },
  });
  const dto = (await mapMessagesToDto(rows, rows[0]?.sectionId ?? "", null))
    .flatMap((m) => m.attachments)
    .find((a) => a.id === gifAttachment.id);
  assert(
    Boolean(dto?.videoUrl?.endsWith(".mp4")),
    "an animated image carries the looping video URL"
  );
  assert(
    Boolean(dto?.posterUrl?.endsWith(".webp")),
    "and the poster to paint before it plays"
  );
}

async function main() {
  await testRawProjection();
  await testVisibility();
  await testDerivativeMapping();
  await testCompression();
  await testHiddenMessages();
  await testAttachmentDtos();

  console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped`);
  await prisma.$disconnect();
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
