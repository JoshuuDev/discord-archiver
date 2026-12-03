"use client";
import { withBasePath } from "@/lib/basePath";

import { useMemo, useState } from "react";

interface SectionOption {
  id: string;
  name: string;
  order: number;
  chapterId: string | null;
  chapterName: string | null;
  guildId: string;
  guildName: string;
  messageCount: number;
}

interface ChapterRow {
  id: string;
  name: string;
  description: string | null;
  order: number;
  sectionCount: number;
  sections: {
    id: string;
    name: string;
    order: number;
    guildId: string;
    guildName: string;
    messageCount: number;
  }[];
}

interface GuildOption {
  id: string;
  name: string;
}

export function ChaptersForm({
  initialChapters,
  initialSections,
  guilds,
}: {
  initialChapters: ChapterRow[];
  initialSections: SectionOption[];
  guilds: GuildOption[];
}) {
  const [chapters, setChapters] = useState(initialChapters);
  const [sections, setSections] = useState(initialSections);
  const [activeId, setActiveId] = useState<string | null>(
    initialChapters[0]?.id ?? null
  );
  const [newName, setNewName] = useState("");
  const [renameValue, setRenameValue] = useState(
    initialChapters[0]?.name ?? ""
  );
  const [guildFilter, setGuildFilter] = useState(guilds[0]?.id ?? "");
  const [picked, setPicked] = useState<Set<string>>(
    () => new Set(initialChapters[0]?.sections.map((s) => s.id) ?? [])
  );
  const [status, setStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const active = chapters.find((c) => c.id === activeId) ?? null;

  const filteredSections = useMemo(() => {
    if (!guildFilter) return sections;
    return sections.filter((s) => s.guildId === guildFilter);
  }, [sections, guildFilter]);

  function selectChapter(id: string) {
    setActiveId(id);
    const ch = chapters.find((c) => c.id === id);
    setRenameValue(ch?.name ?? "");
    setPicked(new Set(ch?.sections.map((s) => s.id) ?? []));
    setStatus(null);
  }

  async function reload(): Promise<ChapterRow[]> {
    const res = await fetch(withBasePath("/api/admin/chapters"));
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to reload");
    setChapters(data.chapters);

    const sRes = await fetch(withBasePath("/api/admin/sections"));
    const sData = await sRes.json();
    if (sRes.ok) {
      setSections(
        sData.sections.map(
          (s: {
            id: string;
            name: string;
            order: number;
            chapterId: string | null;
            chapterName: string | null;
            guildId: string;
            guildName: string;
            messageCount: number;
          }) => ({
            id: s.id,
            name: s.name,
            order: s.order,
            chapterId: s.chapterId,
            chapterName: s.chapterName,
            guildId: s.guildId,
            guildName: s.guildName,
            messageCount: s.messageCount,
          })
        )
      );
    }
    // SAFETY: the response is from our own /api/admin/chapters route, which
    // returns chapters shaped as ChapterRow[].
    return data.chapters as ChapterRow[];
  }

  async function createChapter(e: React.FormEvent) {
    e.preventDefault();
    const name = newName.trim();
    if (!name) return;
    setLoading(true);
    setStatus(null);
    try {
      const res = await fetch(withBasePath("/api/admin/chapters"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Create failed");
      setNewName("");
      const list = await reload();
      // SAFETY: the response is from our own /api/admin/chapters route, whose
      // create handler returns the chapter row (or an error body without id).
      const createdId = data.chapter?.id as string | undefined;
      if (createdId) {
        setActiveId(createdId);
        setRenameValue(data.chapter.name);
        setPicked(new Set());
      } else if (list.length) {
        const last = list[list.length - 1];
        setActiveId(last.id);
        setRenameValue(last.name);
        setPicked(new Set(last.sections.map((s) => s.id)));
      }
      setStatus("Chapter created.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function saveRename() {
    if (!activeId) return;
    const name = renameValue.trim();
    if (!name) {
      setStatus("Name cannot be empty.");
      return;
    }
    setLoading(true);
    setStatus(null);
    try {
      const res = await fetch(withBasePath("/api/admin/chapters"), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: activeId, name }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Rename failed");
      await reload();
      setStatus("Renamed.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function deleteChapter() {
    if (!activeId) return;
    if (
      !confirm(
        "Delete this chapter? Sections will become unassigned (not deleted). Any campaign-level character overrides in it are removed too."
      )
    ) {
      return;
    }
    setLoading(true);
    setStatus(null);
    try {
      const res = await fetch(withBasePath("/api/admin/chapters"), {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: activeId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Delete failed");
      const list = await reload();
      if (list[0]) {
        setActiveId(list[0].id);
        setRenameValue(list[0].name);
        setPicked(new Set(list[0].sections.map((s) => s.id)));
      } else {
        setActiveId(null);
        setRenameValue("");
        setPicked(new Set());
      }
      setStatus(data.message || "Deleted.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function moveChapter(direction: -1 | 1) {
    if (!activeId) return;
    const idx = chapters.findIndex((c) => c.id === activeId);
    const j = idx + direction;
    if (idx < 0 || j < 0 || j >= chapters.length) return;
    const next = [...chapters];
    const tmp = next[idx];
    next[idx] = next[j];
    next[j] = tmp;
    const orderedIds = next.map((c) => c.id);
    setChapters(next.map((c, i) => ({ ...c, order: i })));
    setLoading(true);
    try {
      const res = await fetch(withBasePath("/api/admin/chapters"), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderedIds }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Reorder failed");
      setStatus("Chapter order saved.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
      await reload();
    } finally {
      setLoading(false);
    }
  }

  function togglePick(id: string) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function saveMembership() {
    if (!activeId) return;
    setLoading(true);
    setStatus(null);
    try {
      const sectionIds = [...picked];
      const res = await fetch(withBasePath("/api/admin/chapters"), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: activeId, sectionIds }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Save failed");
      const list = await reload();
      const updated = list.find((c) => c.id === activeId);
      if (updated) {
        setPicked(new Set(updated.sections.map((s) => s.id)));
      }
      setStatus(
        `Saved membership (${sectionIds.length} section(s)). Sections moved from other chapters if needed.`
      );
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <form onSubmit={createChapter} className="flex flex-wrap gap-2 items-end">
        <div className="flex-1 min-w-[12rem]">
          <label className="block text-sm font-medium mb-1">New chapter</label>
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="e.g. Book 1"
            className="w-full bg-[var(--discord-channel)] border border-[#1e1f22] rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-[var(--discord-accent)]"
          />
        </div>
        <button
          type="submit"
          disabled={loading || !newName.trim()}
          className="bg-green-700 hover:bg-green-600 disabled:opacity-40 text-white px-4 py-2 rounded font-medium text-sm"
        >
          Add chapter
        </button>
      </form>

      {status && (
        <p className="text-sm text-[var(--discord-muted)] bg-black/20 p-3 rounded">
          {status}
        </p>
      )}

      <div className="grid md:grid-cols-[16rem_1fr] gap-4">
        <div className="bg-[var(--discord-sidebar)] rounded-lg overflow-hidden overflow-x-auto">
          <div className="px-3 py-2 text-xs font-semibold uppercase tracking-wide text-[var(--discord-muted)] border-b border-[var(--discord-line)]">
            Chapters
          </div>
          {chapters.length === 0 ? (
            <p className="p-4 text-sm text-[var(--discord-muted)]">
              No chapters yet.
            </p>
          ) : (
            <ul className="divide-y divide-black/20">
              {chapters.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => selectChapter(c.id)}
                    className={`w-full text-left px-3 py-2.5 text-sm transition ${
                      c.id === activeId
                        ? "bg-[var(--discord-hover)] text-heading"
                        : "text-[var(--discord-muted)] hover:bg-[var(--discord-hover)] hover:text-[var(--discord-text)]"
                    }`}
                  >
                    <span className="font-medium block truncate">{c.name}</span>
                    <span className="text-xs opacity-60">
                      {c.sectionCount} section
                      {c.sectionCount === 1 ? "" : "s"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="bg-[var(--discord-sidebar)] rounded-lg p-4 space-y-4 min-h-[20rem]">
          {!active ? (
            <p className="text-sm text-[var(--discord-muted)]">
              Select or create a chapter to edit membership.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap gap-2 items-end">
                <div className="flex-1 min-w-[12rem]">
                  <label className="block text-sm font-medium mb-1">
                    Chapter name
                  </label>
                  <input
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    className="w-full bg-[var(--discord-channel)] border border-[#1e1f22] rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-[var(--discord-accent)]"
                  />
                </div>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void saveRename()}
                  className="bg-[var(--discord-accent)] hover:bg-[color-mix(in_srgb,var(--discord-accent)_86%,#000)] disabled:opacity-40 text-heading px-3 py-2 rounded text-sm font-medium"
                >
                  Rename
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void moveChapter(-1)}
                  className="bg-black/30 hover:bg-black/50 px-2 py-2 rounded text-sm"
                  title="Move chapter up in dropdown"
                >
                  ↑
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void moveChapter(1)}
                  className="bg-black/30 hover:bg-black/50 px-2 py-2 rounded text-sm"
                  title="Move chapter down in dropdown"
                >
                  ↓
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void deleteChapter()}
                  className="bg-red-800 hover:bg-red-700 disabled:opacity-40 text-white px-3 py-2 rounded text-sm font-medium"
                >
                  Delete
                </button>
              </div>

              <div>
                <label className="block text-sm font-medium mb-2">
                  Filter sections by guild / server
                </label>
                <select
                  value={guildFilter}
                  onChange={(e) => setGuildFilter(e.target.value)}
                  className="w-full max-w-md bg-[var(--discord-channel)] border border-[#1e1f22] rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-[var(--discord-accent)]"
                >
                  <option value="">All guilds</option>
                  {guilds.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-[var(--discord-muted)] mt-1">
                  Each section belongs to at most one chapter. Checking a
                  section already in another chapter moves it here on save.
                  Membership is global; the guild dropdown only filters this
                  list.
                </p>
              </div>

              <div className="max-h-80 overflow-y-auto rounded-lg border border-[var(--discord-line)] divide-y divide-black/20">
                {filteredSections.length === 0 ? (
                  <p className="p-4 text-sm text-[var(--discord-muted)]">
                    No sections for this guild. Create sections via TOC first.
                  </p>
                ) : (
                  filteredSections.map((s) => {
                    const otherChapter =
                      s.chapterId && s.chapterId !== activeId
                        ? s.chapterName
                        : null;
                    return (
                      <label
                        key={s.id}
                        className="flex items-center gap-3 px-3 py-2 hover:bg-[var(--discord-hover)] cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={picked.has(s.id)}
                          onChange={() => togglePick(s.id)}
                        />
                        <span className="flex-1 min-w-0">
                          <span className="text-sm text-heading block truncate">
                            {s.name}
                          </span>
                          <span className="text-xs text-[var(--discord-muted)]">
                            {s.messageCount.toLocaleString()} msgs ·{" "}
                            {s.guildName}
                            {otherChapter ? (
                              <span className="text-amber-400">
                                {" "}
                                · in “{otherChapter}”
                              </span>
                            ) : null}
                          </span>
                        </span>
                      </label>
                    );
                  })
                )}
              </div>

              <p className="text-xs text-[var(--discord-muted)]">
                {picked.size} section{picked.size === 1 ? "" : "s"} selected for
                this chapter (all guilds).
              </p>

              <button
                type="button"
                disabled={loading}
                onClick={() => void saveMembership()}
                className="bg-green-700 hover:bg-green-600 disabled:opacity-40 text-white px-4 py-2 rounded font-medium text-sm"
              >
                Save section membership
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
