import { notFound } from "next/navigation";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getViewerRole } from "@/lib/auth";
import { visibleMessageWhere } from "@/lib/messageVisibility";
import { MessageList } from "@/components/MessageList";
import { mapMessagesToDto, MESSAGE_PAGE_SIZE } from "@/lib/messages";
import { ActiveSectionSetter } from "@/components/ActiveSectionSetter";
import { UserChrome } from "@/components/UserChrome";
import { MobileNavToggle } from "@/components/MobileNavToggle";
import { SectionTracker } from "@/components/SectionTracker";
import { SectionIntro, SectionOutro, type SectionNavLink } from "@/components/SectionIntro";
import { SectionKeyNav } from "@/components/SectionKeyNav";
import { loadSectionSpeakers } from "@/lib/sectionSpeakers";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
}

export default async function SectionPage({ params }: Props) {
  const { id } = await params;

  const section = await prisma.section.findUnique({
    where: { id },
    include: { originChannel: true, chapter: { select: { name: true } } },
  });

  if (!section) notFound();

  // Non-admins never receive hidden messages
  const role = await getViewerRole();

  const messageWhere: Prisma.MessageWhereInput = {
    sectionId: id,
    ...visibleMessageWhere(role),
  };

  const [rows, speakerSummary, messageCount, sequence] = await Promise.all([
  prisma.message.findMany({
    where: messageWhere,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: MESSAGE_PAGE_SIZE + 1,
    include: {
      attachments: true,
      channel: { select: { id: true, name: true, guildId: true } },
    },
  }),
  loadSectionSpeakers(id, role),
  prisma.message.count({ where: messageWhere }),
  readingSequence(),
  ]);

  // Where this section sits in the reading order (chapters, then sections).
  const at = sequence.findIndex((s) => s.id === id);
  const prev: SectionNavLink | null = at > 0 ? sequence[at - 1] : null;
  const nextItem = at >= 0 ? sequence[at + 1] ?? null : null;
  const next: SectionNavLink | null = nextItem;
  const inChapter = section.chapterId
    ? sequence.filter((s) => s.chapterId === section.chapterId)
    : [];
  const partIndex = inChapter.findIndex((s) => s.id === id);

  const hasMore = rows.length > MESSAGE_PAGE_SIZE;
  const page = hasMore ? rows.slice(0, MESSAGE_PAGE_SIZE) : rows;
  const messages = await mapMessagesToDto(page, id, role);
  const nextCursor = hasMore ? page[page.length - 1]?.id ?? null : null;

  return (
    <>
      <SectionTracker sectionId={id} />
      <ActiveSectionSetter sectionId={id} />
      <SectionKeyNav prevId={prev?.id ?? null} nextId={next?.id ?? null} />
      <header className="h-14 min-h-14 px-1.5 sm:px-4 flex items-center gap-1 sm:gap-2 border-b border-[var(--discord-line)] bg-[var(--discord-bg)] flex-shrink-0">
        <MobileNavToggle />
        <span className="text-lg text-[var(--discord-muted)] flex-shrink-0 hidden xs:inline sm:inline" aria-hidden>
          #
        </span>
        <h1 className="font-semibold text-heading truncate min-w-0 text-sm sm:text-base max-w-[30%] sm:max-w-[40%]">
          {section.name}
        </h1>
        {section.description && (
          <span className="hidden xl:inline text-sm text-[var(--discord-muted)] truncate min-w-0 max-w-[20%]">
            {section.description}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1 sm:gap-2 flex-shrink-0 min-w-0">
          <UserChrome sectionId={id} />
        </div>
      </header>

      <MessageList
        initialMessages={messages}
        sectionId={id}
        initialHasMore={hasMore}
        initialNextCursor={nextCursor}
        mode="read"
        intro={
          <SectionIntro
            key="intro"
            sectionId={id}
            sectionName={section.name}
            chapterName={section.chapter?.name ?? null}
            partIndex={partIndex >= 0 ? partIndex + 1 : null}
            partCount={inChapter.length || null}
            messageCount={messageCount}
            firstAt={speakerSummary.firstAt}
            lastAt={speakerSummary.lastAt}
            speakers={speakerSummary.speakers}
            prev={prev}
            next={next}
          />
        }
        outro={
          <SectionOutro
            key="outro"
            next={next}
            nextChapterName={
              nextItem && nextItem.chapterId !== section.chapterId
                ? nextItem.chapterName
                : null
            }
          />
        }
      />
    </>
  );
}

/**
 * The order a reader moves through sections: chapter by chapter, then by
 * section order, matching the sidebar. Sections outside every chapter follow
 * in plain section order so they still have neighbours.
 */
async function readingSequence(): Promise<
  { id: string; name: string; chapterId: string | null; chapterName: string | null }[]
> {
  const [chapters, sections] = await Promise.all([
    prisma.chapter.findMany({ orderBy: { order: "asc" }, select: { id: true, name: true } }),
    prisma.section.findMany({
      orderBy: { order: "asc" },
      select: { id: true, name: true, chapterId: true },
    }),
  ]);
  const chapterName = new Map(chapters.map((c) => [c.id, c.name]));
  const out: {
    id: string;
    name: string;
    chapterId: string | null;
    chapterName: string | null;
  }[] = chapters.flatMap((c) =>
    sections
      .filter((s) => s.chapterId === c.id)
      .map((s) => ({ ...s, chapterName: c.name }))
  );
  for (const s of sections) {
    if (!s.chapterId || !chapterName.has(s.chapterId)) {
      out.push({ ...s, chapterName: null });
    }
  }
  return out;
}
