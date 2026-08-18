"use client";
import { withBasePath } from "@/lib/basePath";
import { useEffect, useState } from "react";

interface SectionProgress {
  id: string;
  name: string;
  chapterName: string | null;
  messageCount: number;
  viewed: boolean;
  viewCount: number;
  firstViewedAt: string | null;
  lastViewedAt: string | null;
  maxScrollDepth: number;
  totalSeconds: number;
}

interface TimelineItem {
  at: string;
  kind: "search" | "event";
  label: string;
  detail?: { resultCount?: number };
}

interface UserDetailData {
  user: {
    id: string;
    username: string;
    displayName: string | null;
    role: string;
    lastSignInAt: string;
  };
  totalSections: number;
  viewedCount: number;
  sections: SectionProgress[];
  timeline: TimelineItem[];
}

const fmtDuration = (s: number) => {
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem ? `${m}m ${rem}s` : `${m}m`;
};

export function UserDetail({ userId }: { userId: string }) {
  const [data, setData] = useState<UserDetailData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(withBasePath(`/api/admin/analytics/users/${userId}`));
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Failed to load user");
        if (!cancelled) setData(json);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load user");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  if (error) {
    return (
      <div className="bg-[var(--discord-sidebar)] rounded-lg p-4 text-sm text-red-400">
        {error}
      </div>
    );
  }
  if (!data) {
    return (
      <div className="bg-[var(--discord-sidebar)] rounded-lg p-4 text-sm text-[var(--discord-muted)]">
        Loading…
      </div>
    );
  }

  const { user, sections } = data;
  const unviewed = sections.filter((s) => !s.viewed);

  return (
    <div className="space-y-4">
      <div className="bg-[var(--discord-sidebar)] rounded-lg p-4 flex flex-wrap items-center gap-x-8 gap-y-2">
        <div>
          <div className="text-lg font-semibold text-white">
            {user.displayName || user.username || user.id}
          </div>
          <div className="text-sm text-[var(--discord-muted)]">
            {user.username} · {user.role}
          </div>
        </div>
        <div className="text-sm">
          <span className="text-[var(--discord-muted)]">Sections read: </span>
          <span className="font-semibold text-white">
            {data.viewedCount} / {data.totalSections}
          </span>
        </div>
        <div className="text-sm">
          <span className="text-[var(--discord-muted)]">Last sign-in: </span>
          {new Date(user.lastSignInAt).toLocaleDateString()}
        </div>
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        <section className="bg-[var(--discord-sidebar)] rounded-lg p-4">
          <h2 className="font-semibold text-white mb-3 text-sm uppercase tracking-wide">
            Section read-progress
          </h2>
          <ul className="space-y-1.5 max-h-[28rem] overflow-y-auto pr-1">
            {sections.map((s) => (
              <li key={s.id} className="flex items-center gap-2 text-sm">
                <span
                  className={`shrink-0 w-2 h-2 rounded-full ${
                    s.viewed ? "bg-green-500" : "bg-[var(--discord-muted)]/40"
                  }`}
                />
                <span className={`truncate ${s.viewed ? "" : "text-[var(--discord-muted)]"}`}>
                  {s.name}
                </span>
                {s.chapterName && (
                  <span className="shrink-0 text-[10px] text-[var(--discord-muted)]/70">
                    {s.chapterName}
                  </span>
                )}
                {s.viewed && (
                  <span className="ml-auto shrink-0 flex items-center gap-2 text-xs text-[var(--discord-muted)]">
                    {s.viewCount > 1 && `${s.viewCount}×`}
                    {s.maxScrollDepth >= 90 ? (
                      <span className="text-green-400">read</span>
                    ) : s.maxScrollDepth > 0 ? (
                      <span>{s.maxScrollDepth}%</span>
                    ) : null}
                    {s.totalSeconds > 0 && <span>{fmtDuration(s.totalSeconds)}</span>}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>

        <section className="bg-[var(--discord-sidebar)] rounded-lg p-4">
          <h2 className="font-semibold text-white mb-3 text-sm uppercase tracking-wide">
            Not viewed yet
          </h2>
          {unviewed.length === 0 ? (
            <p className="text-sm text-[var(--discord-muted)]">
              This user has viewed every section. 🎉
            </p>
          ) : (
            <ul className="space-y-1.5 max-h-[28rem] overflow-y-auto pr-1">
              {unviewed.map((s) => (
                <li key={s.id} className="flex items-center gap-2 text-sm text-[var(--discord-muted)]">
                  <span className="shrink-0 w-2 h-2 rounded-full bg-[var(--discord-muted)]/40" />
                  <span className="truncate">{s.name}</span>
                  {s.chapterName && (
                    <span className="shrink-0 text-[10px] text-[var(--discord-muted)]/70">
                      {s.chapterName}
                    </span>
                  )}
                  <span className="ml-auto shrink-0 text-xs">{s.messageCount.toLocaleString()} msgs</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="bg-[var(--discord-sidebar)] rounded-lg p-4">
        <h2 className="font-semibold text-white mb-3 text-sm uppercase tracking-wide">
          Recent activity
        </h2>
        {data.timeline.length === 0 ? (
          <p className="text-sm text-[var(--discord-muted)]">No recorded activity yet.</p>
        ) : (
          <ul className="space-y-1.5 max-h-[24rem] overflow-y-auto pr-1">
            {data.timeline.map((t, i) => (
              <li key={i} className="flex items-baseline gap-2 text-sm">
                <span className="shrink-0 text-xs text-[var(--discord-muted)]/70 tabular-nums">
                  {new Date(t.at).toLocaleString()}
                </span>
                <span
                  className={`shrink-0 text-xs px-1.5 py-0.5 rounded ${
                    t.kind === "search"
                      ? "bg-[var(--discord-accent)]/20 text-[var(--discord-accent)]"
                      : "bg-black/30 text-[var(--discord-muted)]"
                  }`}
                >
                  {t.kind === "search" ? "search" : "event"}
                </span>
                <span className="truncate">{t.label}</span>
                {t.detail && t.detail.resultCount !== undefined ? (
                  <span className="shrink-0 text-xs text-[var(--discord-muted)]">
                    {t.detail.resultCount === 0
                      ? "no results"
                      : `${t.detail.resultCount} results`}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
