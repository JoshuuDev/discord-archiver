import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/db";
import { MessageList } from "@/components/MessageList";
import { mapMessagesToDto, MESSAGE_PAGE_SIZE } from "@/lib/messages";
import { ActiveSectionSetter } from "@/components/ActiveSectionSetter";
import { UserChrome } from "@/components/UserChrome";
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
  });

  if (!section) notFound();

  const rows = await prisma.message.findMany({
    where: { sectionId: id },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: MESSAGE_PAGE_SIZE + 1,
    include: { attachments: true },
  });

  const hasMore = rows.length > MESSAGE_PAGE_SIZE;
  const page = hasMore ? rows.slice(0, MESSAGE_PAGE_SIZE) : rows;
  const messages = await mapMessagesToDto(page, id);
  const nextCursor = hasMore ? page[page.length - 1]?.id ?? null : null;
  const versions = await getOverlayVersions(id);

  return (
    <>
      <ActiveSectionSetter sectionId={id} />
      <header className="h-12 px-3 flex items-center gap-2 shadow-md border-b border-black/20 flex-shrink-0 flex-wrap">
        <span className="text-xs font-semibold uppercase tracking-wide px-2 py-0.5 rounded bg-[var(--discord-accent)] text-white flex-shrink-0">
          Editor Mode
        </span>
        <span className="text-lg opacity-60 flex-shrink-0">#</span>
        <h1 className="font-semibold text-white truncate min-w-0 text-sm sm:text-base">
          {section.name}
        </h1>
        <EditorSectionChrome sectionId={id} />
        <div className="ml-auto flex items-center gap-2 flex-shrink-0">
          <Link
            href={`/section/${id}`}
            className="text-xs text-[var(--discord-muted)] hover:text-white px-2 py-1 rounded hover:bg-[var(--discord-hover)]"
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
      />

      <EditorCoachmark />
    </>
  );
}
