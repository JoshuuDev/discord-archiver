import { auth, signIn } from "@/lib/auth";
import Link from "next/link";
import { redirect } from "next/navigation";
import { canAccessAdmin } from "@/lib/roles";
import { isLocalAdminGranted, isLocalRequest } from "@/lib/localAccess";
import type { AppRole } from "@prisma/client";
import { AlertTriangle, BookOpen, Download, GitMerge, List, Pencil, Play } from "lucide-react";
import { prisma } from "@/lib/db";
import { AdminPage } from "@/components/admin/AdminPage";
import { LocalTime } from "@/components/LocalTime";

export default async function AdminOverviewPage() {
  const session = await auth();

  if (!session?.user) {
    const local = await isLocalRequest();
    const localGranted = await isLocalAdminGranted();

    // Local testing: auto-grant the Local Admin session on first visit (once
    // per browser). After sign-out the granted cookie persists, so the Discord
    // sign-in below stays testable from local connections too.
    if (local && !localGranted) {
      redirect(`/api/admin/local-login?next=${encodeURIComponent("/archive/admin")}`);
    }

    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--discord-bg)]">
        <div className="bg-[var(--discord-sidebar)] p-8 rounded-lg shadow-xl max-w-md w-full text-center">
          <h1 className="text-xl font-bold text-heading mb-4">Admin Tools</h1>
          <p className="text-[var(--discord-muted)] mb-6">
            Sign in with Discord to access extraction, TOC, combine, and role
            tools. You can also sign in from the archive top bar.
          </p>
          <form
            action={async () => {
              "use server";
              await signIn("discord", { redirectTo: "/admin" });
            }}
          >
            <button
              type="submit"
              className="w-full bg-[var(--discord-accent)] hover:bg-[color-mix(in_srgb,var(--discord-accent)_86%,#000)] text-white font-medium py-2.5 rounded transition"
            >
              Sign in with Discord
            </button>
          </form>
          {local && (
            <Link
              href="/api/admin/local-login?next=%2Farchive%2Fadmin"
              className="block mt-4 text-sm text-accent hover:underline"
            >
              Sign in as Local Admin (this device)
            </Link>
          )}
          <Link
            href="/"
            className="block mt-4 text-sm text-[var(--discord-muted)] hover:underline"
          >
            ← Back to archive
          </Link>
        </div>
      </div>
    );
  }

  const role =
    // SAFETY: session.user.role is set from the DB AppRole enum by the auth
    // session callback; the cast only bridges next-auth's string typing.
    (session.user.role as AppRole | null) ?? null;
  if (!canAccessAdmin(role)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--discord-bg)]">
        <div className="bg-[var(--discord-sidebar)] p-8 rounded-lg max-w-md text-center">
          <h1 className="text-xl font-bold text-heading mb-2">Access denied</h1>
          <p className="text-[var(--discord-muted)] mb-4">
            Your role ({role || "none"}) cannot access the Admin Panel.
            Administrator is required.
          </p>
          <Link
            href="/"
            className="text-accent hover:underline"
          >
            ← Back to archive
          </Link>
        </div>
      </div>
    );
  }

  const data = await loadOverview();

  return (
    <AdminPage
      title="Overview"
      actions={
        <Link href="/" className="btn">
          Open the reader
        </Link>
      }
    >
      <p className="text-sm text-[var(--discord-muted)] mb-5">
        {data.attention.length === 0
          ? "Nothing needs you right now."
          : `${data.attention.length} ${data.attention.length === 1 ? "thing needs" : "things need"} you.`}
      </p>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] items-start">
        <div className="grid gap-4 min-w-0">
          <section className="panel p-5" aria-labelledby="attn-h">
            <h2 id="attn-h" className="flex items-center gap-2 text-base font-semibold text-heading mb-1">
              <AlertTriangle className="w-4 h-4" aria-hidden />
              Needs attention
            </h2>
            {data.attention.length === 0 ? (
              <p className="py-3 text-sm text-[var(--discord-muted)]">
                Every section is in a chapter, every message is in a section and
                the last extraction of each channel finished.
              </p>
            ) : (
              <ul>
                {data.attention.map((a) => (
                  <li
                    key={a.key}
                    className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 py-3 border-b border-[var(--discord-line)] last:border-0 last:pb-0"
                  >
                    <span
                      className={
                        "w-8 h-8 rounded-lg grid place-items-center " +
                        (a.tone === "bad" ? "chip-bad" : "chip-warn")
                      }
                      aria-hidden
                    >
                      <a.icon className="w-4 h-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-heading">{a.title}</span>
                      <span className="block text-[13px] text-[var(--discord-muted)]">{a.detail}</span>
                    </span>
                    <Link href={a.href} className="btn">
                      {a.action}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {data.running.length > 0 && (
            <section className="panel p-5" aria-labelledby="run-h">
              <h2 id="run-h" className="flex items-center gap-2 text-base font-semibold text-heading mb-3">
                <Download className="w-4 h-4" aria-hidden />
                {data.running.length === 1 ? "Extraction running" : `${data.running.length} extractions running`}
                <Link href="/admin/jobs" className="btn ml-auto">
                  All jobs
                </Link>
              </h2>
              <ul className="grid gap-4">
                {data.running.map((j) => {
                  const pct = j.totalEstimate
                    ? Math.min(100, Math.round((j.processedCount / j.totalEstimate) * 100))
                    : null;
                  return (
                    <li key={j.id} className="grid gap-2">
                      <div className="flex flex-wrap justify-between gap-2 text-[13px] text-[var(--discord-muted)]">
                        <span>
                          <b className="text-heading">#{j.channelName}</b> · started{" "}
                          <LocalTime iso={j.startedAt} />
                        </span>
                        <span>{pct != null ? `${pct}%` : "Counting…"}</span>
                      </div>
                      <div className="h-2 rounded-full bg-[var(--discord-hover)] overflow-hidden" role="progressbar" aria-valuenow={pct ?? undefined} aria-valuemin={0} aria-valuemax={100} aria-label={`#${j.channelName} progress`}>
                        <div className="h-full rounded-full bg-[var(--discord-accent)]" style={{ width: `${pct ?? 8}%` }} />
                      </div>
                      <div className="text-[13px] text-[var(--discord-muted)]">
                        {j.processedCount.toLocaleString()} messages read
                        {j.totalEstimate ? ` of about ${j.totalEstimate.toLocaleString()}` : ""}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          <section className="panel p-5" aria-labelledby="edits-h">
            <h2 id="edits-h" className="flex items-center gap-2 text-base font-semibold text-heading mb-1">
              <Pencil className="w-4 h-4" aria-hidden />
              Recent edits
            </h2>
            {data.edits.length === 0 ? (
              <p className="py-3 text-sm text-[var(--discord-muted)]">
                No Editor Mode changes yet. Edits made from the reader show up here.
              </p>
            ) : (
              <ul>
                {data.edits.map((e) => (
                  <li key={e.id} className="flex items-start gap-3 py-2.5 border-b border-[var(--discord-line)] last:border-0 text-sm">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[var(--discord-text)]">{e.summary}</span>
                      <span className="block text-xs text-[var(--discord-muted)]">
                        {e.author} · {e.sectionName ?? "Everywhere"} · <LocalTime iso={e.at} />
                      </span>
                    </span>
                    {e.sectionId && (
                      <Link href={`/section/${e.sectionId}`} className="btn">
                        Open
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <div className="grid gap-4 min-w-0">
          <section className="panel p-5" aria-labelledby="facts-h">
            <h2 id="facts-h" className="text-base font-semibold text-heading mb-1">
              The archive
            </h2>
            <dl>
              {data.facts.map((f) => (
                <div key={f.label} className="flex justify-between gap-3 py-2.5 border-b border-[var(--discord-line)] last:border-0 text-sm">
                  <dt className="text-[var(--discord-muted)]">{f.label}</dt>
                  <dd className="text-right">
                    <b className="text-heading tabular-nums">{f.value}</b>
                    {f.detail && <span className="block text-xs text-[var(--discord-muted)]">{f.detail}</span>}
                  </dd>
                </div>
              ))}
            </dl>
            <Link href="/admin/analytics" className="inline-block mt-3 text-sm font-medium text-accent hover:underline">
              Open analytics →
            </Link>
          </section>

          <section className="panel p-5" aria-labelledby="short-h">
            <h2 id="short-h" className="text-base font-semibold text-heading mb-3">
              Shortcuts
            </h2>
            <div className="grid gap-2">
              <Link href="/admin/toc" className="btn justify-start">
                <List className="w-4 h-4" aria-hidden />
                Import a table of contents
              </Link>
              <Link href="/admin/chapters" className="btn justify-start">
                <BookOpen className="w-4 h-4" aria-hidden />
                Arrange chapters
              </Link>
              <Link href="/admin/combine" className="btn justify-start">
                <GitMerge className="w-4 h-4" aria-hidden />
                Combine channels
              </Link>
            </div>
            <p className="mt-4 text-[13px] text-[var(--discord-muted)]">
              <Play className="inline w-3.5 h-3.5 mr-1 -mt-0.5" aria-hidden />
              To extract, run <code className="px-1 rounded bg-[var(--discord-channel)]">/extract</code> in
              the channel on Discord. Add <code className="px-1 rounded bg-[var(--discord-channel)]">force:true</code> to
              refresh messages already saved.
            </p>
          </section>
        </div>
      </div>
    </AdminPage>
  );
}

type Attention = {
  key: string;
  tone: "warn" | "bad";
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  detail: string;
  href: string;
  action: string;
};

/** Everything the overview shows, in one round of parallel queries. */
async function loadOverview() {
  const [
    unchaptered,
    unsectioned,
    jobs,
    running,
    messageCount,
    sectionCount,
    chapterCount,
    presetCount,
    memberCount,
    edits,
  ] = await Promise.all([
    prisma.section.findMany({
      where: { chapterId: null },
      orderBy: { order: "asc" },
      select: { name: true },
    }),
    prisma.message.count({ where: { sectionId: null } }),
    // Latest job per channel decides whether that channel is in trouble.
    prisma.extractionJob.findMany({
      orderBy: { createdAt: "desc" },
      take: 200,
      select: { channelId: true, status: true, error: true },
    }),
    prisma.extractionJob.findMany({
      where: { status: "running" },
      orderBy: { startedAt: "desc" },
      select: { id: true, channelId: true, processedCount: true, totalEstimate: true, startedAt: true },
    }),
    prisma.message.count(),
    prisma.section.count(),
    prisma.chapter.count(),
    prisma.characterPreset.count().catch(() => 0),
    prisma.appUser.count(),
    prisma.editEvent.findMany({
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { id: true, summary: true, authorId: true, sectionId: true, createdAt: true },
    }),
  ]);

  const latestByChannel = new Map<string, { status: string; error: string | null }>();
  for (const j of jobs) if (!latestByChannel.has(j.channelId)) latestByChannel.set(j.channelId, j);
  const failed = [...latestByChannel].filter(([, j]) => j.status === "failed");

  const channelIds = [...new Set([...failed.map(([id]) => id), ...running.map((j) => j.channelId)])];
  const [channels, authors, sections] = await Promise.all([
    prisma.channel.findMany({ where: { id: { in: channelIds } }, select: { id: true, name: true } }),
    prisma.appUser.findMany({
      where: { id: { in: [...new Set(edits.map((e) => e.authorId))] } },
      select: { id: true, username: true, displayName: true },
    }),
    prisma.section.findMany({
      where: { id: { in: edits.flatMap((e) => (e.sectionId ? [e.sectionId] : [])) } },
      select: { id: true, name: true },
    }),
  ]);
  const channelName = new Map(channels.map((c) => [c.id, c.name]));
  const authorName = new Map(authors.map((a) => [a.id, a.displayName || a.username]));
  const sectionName = new Map(sections.map((s) => [s.id, s.name]));

  const attention: Attention[] = [];
  if (unchaptered.length > 0) {
    const names = unchaptered.slice(0, 2).map((s) => `“${s.name}”`).join(" and ");
    attention.push({
      key: "unchaptered",
      tone: "warn",
      icon: BookOpen,
      title: `${unchaptered.length} ${unchaptered.length === 1 ? "section is" : "sections are"} in no chapter`,
      detail: `Readers can't reach ${names}${unchaptered.length > 2 ? ` and ${unchaptered.length - 2} more` : ""} from the sidebar.`,
      href: "/admin/chapters",
      action: "Assign",
    });
  }
  for (const [id, j] of failed) {
    attention.push({
      key: `failed-${id}`,
      tone: "bad",
      icon: Download,
      title: `#${channelName.get(id) ?? id} extraction failed`,
      detail: j.error ? j.error.slice(0, 160) : "The last run stopped with an error. Run /extract again in Discord.",
      href: "/admin/jobs",
      action: "Open jobs",
    });
  }
  if (unsectioned > 0) {
    attention.push({
      key: "unsectioned",
      tone: "warn",
      icon: List,
      title: `${unsectioned.toLocaleString()} ${unsectioned === 1 ? "message is" : "messages are"} in no section`,
      detail: "They can't be read or searched. Refresh assignments, or import a TOC that covers them.",
      href: "/admin/sections",
      action: "Review",
    });
  }

  return {
    attention,
    running: running.map((j) => ({
      ...j,
      channelName: channelName.get(j.channelId) ?? j.channelId,
      startedAt: j.startedAt?.toISOString() ?? null,
    })),
    edits: edits.map((e) => ({
      id: e.id,
      summary: e.summary,
      author: authorName.get(e.authorId) ?? "Someone",
      sectionId: e.sectionId,
      sectionName: e.sectionId ? sectionName.get(e.sectionId) ?? "a section" : null,
      at: e.createdAt.toISOString(),
    })),
    facts: [
      { label: "Messages", value: messageCount.toLocaleString(), detail: null },
      { label: "Sections", value: sectionCount.toLocaleString(), detail: `in ${chapterCount} ${chapterCount === 1 ? "chapter" : "chapters"}` },
      { label: "Character presets", value: presetCount.toLocaleString(), detail: null },
      { label: "Members", value: memberCount.toLocaleString(), detail: "people who have signed in" },
    ],
  };
}
