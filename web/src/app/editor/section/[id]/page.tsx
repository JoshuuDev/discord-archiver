import { notFound } from "next/navigation";
import Link from "next/link";
import type { AppRole, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { auth } from "@/lib/auth";
import { canAccessAdmin } from "@/lib/roles";
import { MessageList } from "@/components/MessageList";
import { mapMessagesToDto, MESSAGE_PAGE_SIZE } from "@/lib/messages";
import { ActiveSectionSetter } from "@/components/ActiveSectionSetter";
import { UserChrome } from "@/components/UserChrome";
import { MobileNavToggle } from "@/components/MobileNavToggle";
import { getOverlayVersions } from "@/lib/overlay";
import { EditorSectionChrome } from "@/components/EditorSectionChrome";
import { EditorCoachmark } from "@/components/EditorCoachmark";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
}

export default async function EditorSectionPage({ params }: Props) {
  const { id } = await params;

  const section = await prisma.section.findUnique({
    where: { id },
    include: {
      chapter: {
        select: {
          id: true,
          name: true,
          _count: { select: { sections: true } },
        },
      },
    },
  });

  if (!section) notFound();

  // Non-admins never receive hidden messages (same as reader / messages API)
  const session = await auth();
  const role =
    // SAFETY: the session role is written by the auth callback from the DB
    // role column, whose values are the AppRole enum.
    (session?.user?.role as AppRole | null | undefined) ?? null;
  const isAdmin = canAccessAdmin(role);

  let hiddenIds: string[] = [];
  if (!isAdmin) {
    const allHidden = await prisma.messageContentOverride.findMany({
      where: { hidden: true, deletedAt: null },
      select: { messageId: true },
      take: 20_000,
    });
    hiddenIds = allHidden.map((h) => h.messageId);
  }

  const messageWhere: Prisma.MessageWhereInput = { sectionId: id };
  if (hiddenIds.length) {
    messageWhere.id = { notIn: hiddenIds };
  }

  const rows = await prisma.message.findMany({
    where: messageWhere,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: MESSAGE_PAGE_SIZE + 1,
    include: {
      attachments: true,
      channel: { select: { id: true, name: true, guildId: true } },
    },
  });

  const hasMore = rows.length > MESSAGE_PAGE_SIZE;
  const page = hasMore ? rows.slice(0, MESSAGE_PAGE_SIZE) : rows;
  const messages = await mapMessagesToDto(page, id);
  const nextCursor = hasMore ? page[page.length - 1]?.id ?? null : null;
  const versions = await getOverlayVersions(id);

  return (
    <>
      <ActiveSectionSetter sectionId={id} />
      <header className="min-h-12 px-1.5 sm:px-3 flex items-center gap-1 sm:gap-2 shadow-md border-b border-black/20 flex-shrink-0">
        <MobileNavToggle />
        <span className="text-[10px] sm:text-xs font-semibold uppercase tracking-wide px-1.5 sm:px-2 py-0.5 rounded bg-[var(--discord-accent)] text-white flex-shrink-0">
          <span className="sm:hidden">Edit</span>
          <span className="hidden sm:inline">Editor Mode</span>
        </span>
        <span className="text-lg opacity-60 flex-shrink-0 hidden sm:inline">#</span>
        <h1 className="font-semibold text-heading truncate min-w-0 flex-1 text-sm sm:text-base">
          {section.name}
        </h1>
        <div className="hidden sm:block">
          <EditorSectionChrome sectionId={id} />
        </div>
        <div className="ml-auto flex items-center gap-1 sm:gap-2 flex-shrink-0">
          <div className="sm:hidden">
            <EditorSectionChrome sectionId={id} />
          </div>
          <Link
            href={`/section/${id}`}
            className="hidden md:inline text-xs text-[var(--discord-muted)] hover:text-heading px-2 py-1 rounded hover:bg-[var(--discord-hover)]"
          >
            Exit
          </Link>
          <UserChrome sectionId={id} compact />
        </div>
      </header>

      <MessageList
        initialMessages={messages}
        sectionId={id}
        initialHasMore={hasMore}
        initialNextCursor={nextCursor}
        mode="edit"
        sectionVersion={versions.sectionVersion}
        globalVersion={versions.globalVersion}
        chapterId={section.chapter?.id ?? null}
        chapterName={section.chapter?.name ?? null}
        chapterSectionCount={section.chapter?._count.sections ?? 0}
        chapterVersion={versions.chapterVersion}
      />

      <EditorCoachmark />
    </>
  );
}
