"use client";
import { withBasePath } from "@/lib/basePath";

import { useCallback, useMemo, useState } from "react";

export interface SectionRow {
  id: string;
  name: string;
  order: number;
  chapterId: string | null;
  chapterName: string | null;
  startMessageId: string | null;
  endMessageId: string | null;
  isCombined: boolean;
  originChannelId: string;
  channelName: string;
  guildId: string;
  guildName: string;
  messageCount: number;
}

interface GuildOption {
  id: string;
  name: string;
}

export function SectionsForm({
  initialSections,
  guilds,
}: {
  initialSections: SectionRow[];
  guilds: GuildOption[];
}) {
  const [sections, setSections] = useState(initialSections);
  const [guildFilter, setGuildFilter] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const filtered = useMemo(() => {
    if (!guildFilter) return sections;
    return sections.filter((s) => s.guildId === guildFilter);
  }, [sections, guildFilter]);

  const reload = useCallback(async () => {
    const res = await fetch(withBasePath("/api/admin/sections"));
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load");
    setSections(data.sections);
    setSelected(new Set());
  }, []);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    if (selected.size === filtered.length) {
      setSelected(new Set());
    } else {
      setSelected(new Set(filtered.map((s) => s.id)));
    }
  }

  async function saveName(id: string) {
    const name = editName.trim();
    if (!name) {
      setStatus("Name cannot be empty.");
      return;
    }
    setLoading(true);
    setStatus(null);
    try {
      const res = await fetch(withBasePath("/api/admin/sections"), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, name }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Rename failed");
      setSections((prev) =>
        prev.map((s) => (s.id === id ? { ...s, name } : s))
      );
      setEditingId(null);
      setStatus("Renamed.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function move(id: string, direction: -1 | 1) {
    const idx = sections.findIndex((s) => s.id === id);
    if (idx < 0) return;
    const j = idx + direction;
    if (j < 0 || j >= sections.length) return;
    const next = [...sections];
    const tmp = next[idx];
    next[idx] = next[j];
    next[j] = tmp;
    const orderedIds = next.map((s) => s.id);
    setSections(next.map((s, i) => ({ ...s, order: i })));
    setLoading(true);
    setStatus(null);
    try {
      const res = await fetch(withBasePath("/api/admin/sections"), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderedIds }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Reorder failed");
      setStatus("Order saved.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
      try {
        await reload();
      } catch {
        /* ignore */
      }
    } finally {
      setLoading(false);
    }
  }

  async function deleteSelected() {
    if (selected.size === 0) return;
    if (
      !confirm(
        `Delete ${selected.size} section(s)? Messages will become unassigned (not deleted).`
      )
    ) {
      return;
    }
    setLoading(true);
    setStatus(null);
    try {
      const res = await fetch(withBasePath("/api/admin/sections"), {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [...selected] }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Delete failed");
      setSections((prev) => prev.filter((s) => !selected.has(s.id)));
      setSelected(new Set());
      setStatus(data.message || "Deleted.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function refreshAssignments(onlySelected: boolean) {
    setLoading(true);
    setStatus(null);
    try {
      type RefreshBody = { action: string; sectionIds?: string[] };
      const body: RefreshBody = {
        action: "refreshAssignments",
      };
      if (onlySelected) {
        if (selected.size === 0) {
          setStatus("Select sections to refresh, or use Refresh all.");
          setLoading(false);
          return;
        }
        body.sectionIds = [...selected];
      }
      const res = await fetch(withBasePath("/api/admin/sections"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Refresh failed");
      setStatus(data.message || "Refreshed.");
      await reload();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-sm text-[var(--discord-muted)] flex items-center gap-2">
          Guild filter
          <select
            value={guildFilter}
            onChange={(e) => setGuildFilter(e.target.value)}
            className="bg-[var(--discord-channel)] border border-[#1e1f22] rounded px-2 py-1.5 text-sm text-[var(--discord-text)] focus:outline-none focus:border-[var(--discord-accent)]"
          >
            <option value="">All guilds</option>
            {guilds.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          disabled={loading || selected.size === 0}
          onClick={deleteSelected}
          className="bg-red-800 hover:bg-red-700 disabled:opacity-40 text-white px-3 py-1.5 rounded text-sm font-medium"
        >
          Delete selected
        </button>
        <button
          type="button"
          disabled={loading}
          onClick={() => refreshAssignments(true)}
          className="bg-[var(--discord-accent)] hover:bg-[color-mix(in_srgb,var(--discord-accent)_86%,#000)] disabled:opacity-40 text-heading px-3 py-1.5 rounded text-sm font-medium"
        >
          Refresh selected
        </button>
        <button
          type="button"
          disabled={loading}
          onClick={() => refreshAssignments(false)}
          className="bg-green-800 hover:bg-green-700 disabled:opacity-40 text-white px-3 py-1.5 rounded text-sm font-medium"
        >
          Refresh all assignments
        </button>
      </div>

      <p className="text-xs text-[var(--discord-muted)]">
        After running <code className="bg-black/30 px-1 rounded">/extract</code>{" "}
        (or force), use Refresh to re-assign messages into existing section
        ranges without recreating sections.
      </p>

      {status && (
        <p className="text-sm text-[var(--discord-muted)] bg-black/20 p-3 rounded">
          {status}
        </p>
      )}

      <div className="bg-[var(--discord-sidebar)] rounded-lg overflow-hidden overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-black/20 text-[var(--discord-muted)]">
            <tr>
              <th className="p-2 w-10">
                <input
                  type="checkbox"
                  checked={
                    filtered.length > 0 && selected.size === filtered.length
                  }
                  onChange={toggleAll}
                  aria-label="Select all"
                />
              </th>
              <th className="text-left p-2 w-16">Order</th>
              <th className="text-left p-2">Name</th>
              <th className="text-left p-2">Guild</th>
              <th className="text-left p-2">Channel</th>
              <th className="text-left p-2">Chapter</th>
              <th className="text-right p-2">Msgs</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td
                  colSpan={7}
                  className="p-4 text-[var(--discord-muted)] text-center"
                >
                  No sections yet. Use TOC → Sections to create some.
                </td>
              </tr>
            ) : (
              filtered.map((s) => {
                const globalIdx = sections.findIndex((x) => x.id === s.id);
                return (
                  <tr key={s.id} className="border-t border-[var(--discord-line)]">
                    <td className="p-2 text-center">
                      <input
                        type="checkbox"
                        checked={selected.has(s.id)}
                        onChange={() => toggle(s.id)}
                        aria-label={`Select ${s.name}`}
                      />
                    </td>
                    <td className="p-2">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={loading || globalIdx <= 0}
                          onClick={() => move(s.id, -1)}
                          className="px-1.5 py-0.5 rounded bg-black/20 hover:bg-black/40 disabled:opacity-30 text-xs"
                          title="Move up"
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          disabled={
                            loading || globalIdx >= sections.length - 1
                          }
                          onClick={() => move(s.id, 1)}
                          className="px-1.5 py-0.5 rounded bg-black/20 hover:bg-black/40 disabled:opacity-30 text-xs"
                          title="Move down"
                        >
                          ↓
                        </button>
                      </div>
                    </td>
                    <td className="p-2">
                      {editingId === s.id ? (
                        <form
                          className="flex gap-2 items-center"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void saveName(s.id);
                          }}
                        >
                          <input
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="flex-1 min-w-0 bg-[var(--discord-channel)] border border-[#1e1f22] rounded px-2 py-1 text-sm focus:outline-none focus:border-[var(--discord-accent)]"
                            autoFocus
                          />
                          <button
                            type="submit"
                            disabled={loading}
                            className="text-xs text-green-400 hover:underline"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="text-xs text-[var(--discord-muted)] hover:underline"
                          >
                            Cancel
                          </button>
                        </form>
                      ) : (
                        <button
                          type="button"
                          className="font-medium text-left hover:underline"
                          onClick={() => {
                            setEditingId(s.id);
                            setEditName(s.name);
                          }}
                          title="Click to rename"
                        >
                          {s.name}
                          {s.isCombined ? (
                            <span className="ml-1 text-xs text-[var(--discord-muted)]">
                              · combined
                            </span>
                          ) : null}
                        </button>
                      )}
                    </td>
                    <td
                      className="p-2 text-[var(--discord-muted)] max-w-[8rem] truncate"
                      title={s.guildId}
                    >
                      {s.guildName}
                    </td>
                    <td
                      className="p-2 text-[var(--discord-muted)] max-w-[8rem] truncate"
                      title={s.originChannelId}
                    >
                      #{s.channelName}
                    </td>
                    <td className="p-2 text-[var(--discord-muted)]">
                      {s.chapterName || (
                        <span className="opacity-50">—</span>
                      )}
                    </td>
                    <td className="p-2 text-right tabular-nums text-[var(--discord-muted)]">
                      {s.messageCount.toLocaleString()}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
