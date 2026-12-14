/**
 * DB-backed guard for the multi-section DTO mapping that archive search needs.
 *
 * The single-section path is what every reader page uses, so the multi-section
 * path must produce byte-identical DTOs for a single section, and must resolve
 * each section's own overlay when messages from several sections are mapped
 * together.
 *
 * Run with env sourced (see web/AGENTS.md):
 *   set -a; source ../.env; set +a
 *   export DATABASE_URL="postgresql://discord:$POSTGRES_PASSWORD@127.0.0.1:5432/discord_archive"
 *   npm run test:multidto
 */
import { prisma } from "@/lib/db";
import { mapMessagesToDto, mapMessagesToDtoMultiSection } from "./messages";

let passed = 0;
let failed = 0;

function assert(cond: boolean, msg: string) {
  if (cond) {
    passed++;
    console.log(`  ✓ ${msg}`);
  } else {
    failed++;
    console.error(`  ✗ ${msg}`);
  }
}

function assertEqual<T>(actual: T, expected: T, msg: string) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) {
    console.error(`    expected ${JSON.stringify(expected)}`);
    console.error(`    got      ${JSON.stringify(actual)}`);
  }
  assert(ok, msg);
}

/** DTOs cross a JSON boundary in production; compare them that way. */
function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

const messageInclude = {
  attachments: true,
  channel: { select: { id: true, name: true, guildId: true } },
} as const;

async function pageOf(sectionId: string, take: number) {
  return prisma.message.findMany({
    where: { sectionId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take,
    include: messageInclude,
  });
}

async function main() {
  // Prefer a section that actually has an overlay: split precedence and speaker
  // overrides are exactly what the multi-section path could get wrong.
  const split = await prisma.characterSplit.findFirst({
    where: { deletedAt: null },
    select: { sectionId: true },
  });
  const speaker = await prisma.speakerOverride.findFirst({
    where: { deletedAt: null, sectionId: { not: null } },
    select: { sectionId: true },
  });
  const richSectionId = split?.sectionId ?? speaker?.sectionId ?? null;
  const anySection = await prisma.section.findFirst({
    where: { messages: { some: {} } },
    orderBy: { order: "asc" },
    select: { id: true, name: true },
  });
  const sectionId = richSectionId ?? anySection?.id;
  assert(Boolean(sectionId), "found a section to test with");
  if (!sectionId) {
    console.error("no section available — is DATABASE_URL pointing at the archive?");
    process.exit(1);
  }

  const page = await pageOf(sectionId, 20);
  assert(page.length > 0, `loaded ${page.length} messages from the test section`);
  // SAFETY: the query selects `sectionId` as a scalar column, and `where`
  // constrains it to this section, so every row carries that id.
  assert(
    page.every((m) => m.sectionId === sectionId),
    "every loaded row belongs to the section"
  );

  {
    const single = await mapMessagesToDto(page, sectionId, null);
    const multi = await mapMessagesToDtoMultiSection(page, null);
    assertEqual(multi.length, single.length, "multi-section maps the same number of rows");
    assertEqual(
      plain(multi),
      plain(single),
      "one section: multi-section output is identical to the reader's mapping"
    );
  }

  {
    // Two sections in one call: each message must keep its OWN section's name,
    // avatar, split and overlay version.
    const other = await prisma.section.findFirst({
      where: { id: { not: sectionId }, messages: { some: {} } },
      orderBy: { order: "desc" },
      select: { id: true },
    });
    assert(Boolean(other), "found a second section");
    if (other) {
      const pageA = await pageOf(sectionId, 10);
      const pageB = await pageOf(other.id, 10);
      const combined = [...pageA, ...pageB];
      const merged = plain(await mapMessagesToDtoMultiSection(combined, null));
      const expectedA = plain(await mapMessagesToDto(pageA, sectionId, null));
      const expectedB = plain(await mapMessagesToDto(pageB, other.id, null));

      assertEqual(merged.length, combined.length, "every row survives the combined mapping");
      const byId = new Map(
        merged.map((m, i) => [combined[i].id, m] as const)
      );
      let mismatches = 0;
      for (const expected of [...expectedA, ...expectedB]) {
        const got = byId.get(expected.id);
        if (JSON.stringify(got) !== JSON.stringify(expected)) {
          mismatches++;
          if (mismatches === 1) {
            console.error(`    first mismatch on ${expected.id}`);
            console.error(`    expected ${JSON.stringify(expected)}`);
            console.error(`    got      ${JSON.stringify(got)}`);
          }
        }
      }
      assertEqual(
        mismatches,
        0,
        "per-message DTOs match their own section's mapping when mapped together"
      );

      // And rows keep the section they came from.
      assertEqual(
        merged.slice(0, pageA.length).map((m) => m.id),
        pageA.map((m) => m.id),
        "combined mapping preserves the input order"
      );
    }
  }

  {
    // Orphans (no section) are unreachable in the reader, so search must never
    // hand back a row for one.
    const orphan = await prisma.message.findFirst({
      where: { sectionId: null },
      select: { id: true },
    });
    assert(Boolean(orphan), "an orphan message exists to test with");
    if (orphan) {
      const rows = await prisma.message.findMany({
        where: { id: { in: [orphan.id, page[0].id] } },
        include: messageInclude,
      });
      const mapped = await mapMessagesToDtoMultiSection(rows, null);
      assertEqual(mapped.length, 1, "the orphan row is dropped, the sectioned row is kept");
      assertEqual(mapped[0].id, page[0].id, "the surviving row is the sectioned one");
    }
  }

  {
    // A hidden parent's text must never reach a non-admin through the reply
    // preview of a visible message that replies to it.
    const hiddenIds = (
      await prisma.messageContentOverride.findMany({
        where: { hidden: true, deletedAt: null },
        select: { messageId: true },
      })
    ).map((o) => o.messageId);
    const reply = hiddenIds.length
      ? await prisma.message.findFirst({
          where: { replyToId: { in: hiddenIds }, sectionId: { not: null } },
          include: messageInclude,
        })
      : null;
    const hiddenParent = reply?.replyToId ? { messageId: reply.replyToId } : null;
    if (!reply?.sectionId || !hiddenParent) {
      console.log("  - no hidden message with a reply; skipping hidden preview check");
    } else {
      {
        for (const role of [null, "USER", "TRUSTED"] as const) {
          const [dto] = await mapMessagesToDto([reply], reply.sectionId, role);
          assertEqual(
            plain(dto.replyTo),
            { id: hiddenParent.messageId, authorName: "", authorAvatar: null, content: "", hidden: true },
            `${role ?? "guest"}: hidden reply parent is a placeholder`
          );
          const [multi] = await mapMessagesToDtoMultiSection([reply], role);
          assertEqual(
            plain(multi.replyTo),
            plain(dto.replyTo),
            `${role ?? "guest"}: search maps the hidden parent the same way`
          );
        }
        const [admin] = await mapMessagesToDto([reply], reply.sectionId, "ADMINISTRATOR");
        assert(
          admin.replyTo?.hidden === undefined && admin.replyTo?.id === hiddenParent.messageId,
          "administrator still sees the hidden parent's preview"
        );
      }
    }
  }

  {
    // A reply preview names the parent the way the parent itself is shown: a
    // character range over the parent wins over the player's speaker override.
    // Before the fix, reply previews showed the player's override name while
    // the parent message showed the character name.
    const splits = await prisma.characterSplit.findMany({
      where: { deletedAt: null },
      select: { sectionId: true, discordUserId: true, startMessageId: true, endMessageId: true },
      take: 500,
    });
    let reply: Awaited<ReturnType<typeof pageOf>>[number] | null = null;
    for (const s of splits) {
      const parents = await prisma.message.findMany({
        where: {
          sectionId: s.sectionId,
          authorId: s.discordUserId,
          id: { gte: s.startMessageId, lte: s.endMessageId },
        },
        select: { id: true },
        take: 200,
      });
      if (parents.length === 0) continue;
      const found = await prisma.message.findFirst({
        where: { replyToId: { in: parents.map((p) => p.id) }, sectionId: s.sectionId },
        include: messageInclude,
      });
      if (found) {
        reply = found;
        break;
      }
    }
    if (!reply?.sectionId || !reply.replyToId) {
      console.log("  - no reply to a message inside a character range; skipping preview check");
    } else {
      const parentRow = await prisma.message.findUniqueOrThrow({
        where: { id: reply.replyToId },
        include: messageInclude,
      });
      const [parentDto] = await mapMessagesToDto([parentRow], parentRow.sectionId ?? reply.sectionId, "ADMINISTRATOR");
      const [replyDto] = await mapMessagesToDto([reply], reply.sectionId, "ADMINISTRATOR");
      assertEqual(
        replyDto.replyTo?.authorName,
        parentDto.authorName,
        `reply ${reply.id}: preview uses the character name the parent shows`
      );
      const [searchDto] = await mapMessagesToDtoMultiSection([reply], "ADMINISTRATOR");
      assertEqual(
        searchDto.replyTo?.authorName,
        parentDto.authorName,
        "search shows the same character name in the preview"
      );
    }
  }

  console.log(`\nmultiSection: ${passed} passed, ${failed} failed`);
  await prisma.$disconnect();
  if (failed > 0) process.exit(1);
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
