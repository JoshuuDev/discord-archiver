import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { MessageList } from "@/components/MessageList";
import { mapMessagesToDto, MESSAGE_PAGE_SIZE } from "@/lib/messages";
import { ActiveSectionSetter } from "@/components/ActiveSectionSetter";
import { UserChrome } from "@/components/UserChrome";
import { MobileNavToggle } from "@/components/MobileNavToggle";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
}

export default async function SectionPage({ params }: Props) {
  const { id } = await params;

  const section = await prisma.section.findUnique({
    where: { id },
    include: { originChannel: true },
  });

  if (!section) notFound();

  const rows = await prisma.message.findMany({
    where: { sectionId: id },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: MESSAGE_PAGE_SIZE + 1,
    include: {
      attachments: true,
    },
  });

  const hasMore = rows.length > MESSAGE_PAGE_SIZE;
  const page = hasMore ? rows.slice(0, MESSAGE_PAGE_SIZE) : rows;
  const messages = await mapMessagesToDto(page, id);
  const nextCursor = hasMore ? page[page.length - 1]?.id ?? null : null;

  return (
    <>
      <ActiveSectionSetter sectionId={id} />
      <header className="h-12 min-h-12 px-1.5 sm:px-4 flex items-center gap-1.5 sm:gap-3 shadow-md border-b border-black/20 flex-shrink-0">
        <MobileNavToggle />
        <span className="text-lg opacity-60 flex-shrink-0 hidden xs:inline sm:inline">
          #
        </span>
        <h1 className="font-semibold text-white truncate min-w-0 flex-1 text-sm sm:text-base">
          {section.name}
        </h1>
        {section.description && (
          <span className="hidden lg:inline text-sm text-[var(--discord-muted)] truncate min-w-0 max-w-[40%]">
            {section.description}
          </span>
        )}
        <div className="ml-auto flex-shrink-0">
          <UserChrome sectionId={id} />
        </div>
      </header>

      <MessageList
        initialMessages={messages}
        sectionId={id}
        initialHasMore={hasMore}
        initialNextCursor={nextCursor}
        mode="read"
      />
    </>
  );
}
