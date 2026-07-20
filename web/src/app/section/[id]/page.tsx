import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { MessageList } from "@/components/MessageList";
import { getMinioUrl } from "@/lib/utils";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ before?: string; after?: string }>;
}

export default async function SectionPage({ params, searchParams }: Props) {
  const { id } = await params;
  const sp = await searchParams;

  const section = await prisma.section.findUnique({
    where: { id },
    include: { originChannel: true },
  });

  if (!section) notFound();

  const take = 150;
  const messages = await prisma.message.findMany({
    where: { sectionId: id },
    orderBy: { createdAt: "asc" },
    take,
    ...(sp.after
      ? { cursor: { id: sp.after }, skip: 1 }
      : sp.before
        ? {
            cursor: { id: sp.before },
            skip: 1,
            // when paging backward we still want chronological order for display
          }
        : {}),
    include: {
      attachments: true,
    },
  });

  // If we used "before", messages came newest-first; reverse for display
  if (sp.before) {
    messages.reverse();
  }

  // Resolve user overrides for these authors
  const authorIds = [...new Set(messages.map((m) => m.authorId))];
  const overrides = await prisma.userOverride.findMany({
    where: {
      discordUserId: { in: authorIds },
      OR: [{ sectionId: id }, { sectionId: null }],
    },
  });

  // Prefer section-specific override
  const overrideMap = new Map<string, { nickname: string | null; avatarKey: string | null }>();
  for (const o of overrides) {
    if (o.sectionId === id || !overrideMap.has(o.discordUserId)) {
      overrideMap.set(o.discordUserId, {
        nickname: o.nickname,
        avatarKey: o.avatarKey,
      });
    }
  }

  const sections = await prisma.section.findMany({
    orderBy: { order: "asc" },
    select: { id: true, name: true },
  });

  return (
    <div className="flex h-screen">
      {/* Sidebar */}
      <aside className="w-60 flex-shrink-0 bg-[var(--discord-sidebar)] flex flex-col">
        <div className="h-12 px-4 flex items-center shadow-md font-semibold text-white border-b border-black/20">
          Discord Archiver Viewer
        </div>
        <div className="flex-1 overflow-y-auto py-2">
          <div className="px-2 mb-1">
            <span className="text-xs font-semibold uppercase tracking-wide text-[var(--discord-muted)] px-2">
              Sections
            </span>
          </div>
          {sections.map((s) => (
            <Link
              key={s.id}
              href={`/section/${s.id}`}
              className={`flex items-center gap-2 mx-2 px-2 py-1.5 rounded transition-colors ${
                s.id === id
                  ? "bg-[var(--discord-hover)] text-white"
                  : "text-[var(--discord-muted)] hover:bg-[var(--discord-hover)] hover:text-[var(--discord-text)]"
              }`}
            >
              <span className="text-lg opacity-60">#</span>
              <span className="truncate text-sm">{s.name}</span>
            </Link>
          ))}
        </div>
      </aside>

      {/* Chat area */}
      <main className="flex-1 flex flex-col bg-[var(--discord-bg)] min-w-0">
        <header className="h-12 px-4 flex items-center shadow-md border-b border-black/20">
          <span className="text-lg opacity-60 mr-2">#</span>
          <h1 className="font-semibold text-white truncate">{section.name}</h1>
          {section.description && (
            <span className="ml-3 text-sm text-[var(--discord-muted)] truncate">
              {section.description}
            </span>
          )}
        </header>

        <MessageList
          messages={messages.map((m) => {
            const ov = overrideMap.get(m.authorId);
            const avatarUrl =
              getMinioUrl(ov?.avatarKey, "avatars") ||
              m.authorAvatarUrl ||
              `https://cdn.discordapp.com/embed/avatars/${Number(m.authorId) % 5}.png`;
            return {
              id: m.id,
              content: m.content,
              createdAt: m.createdAt.toISOString(),
              authorId: m.authorId,
              authorName: ov?.nickname || m.authorDisplayName || m.authorUsername,
              authorAvatar: avatarUrl,
              attachments: m.attachments.map((a) => ({
                id: a.id,
                url: getMinioUrl(a.storageKey, "attachments") || a.discordUrl,
                filename: a.filename,
                contentType: a.contentType,
                isImage: a.isImage,
                isSpoiler: a.isSpoiler,
                width: a.width,
                height: a.height,
              })),
              raw: m.raw as any,
            };
          })}
          sectionId={id}
        />
      </main>
    </div>
  );
}
