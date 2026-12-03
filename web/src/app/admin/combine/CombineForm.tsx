"use client";
import { withBasePath } from "@/lib/basePath";

import { useMemo, useState } from "react";

interface SectionOption {
  id: string;
  name: string;
  originChannelId: string;
  isCombined: boolean;
  guildId?: string | null;
  guildName?: string | null;
  _count: { messages: number };
}

interface ChannelOption {
  id: string;
  name: string;
  guildId?: string | null;
  guildName?: string | null;
  _count: { messages: number };
}

interface GuildOption {
  id: string;
  name: string;
}

export function CombineForm({
  sections,
  channels,
  guilds = [],
  onDone,
}: {
  sections: SectionOption[];
  channels: ChannelOption[];
  guilds?: GuildOption[];
  onDone?: () => void;
}) {
  const [guildFilter, setGuildFilter] = useState<string>("");
  const [originMode, setOriginMode] = useState<"section" | "channel">("section");
  const [originSectionId, setOriginSectionId] = useState(sections[0]?.id ?? "");
  const [originChannelId, setOriginChannelId] = useState(channels[0]?.id ?? "");
  const [selectedSources, setSelectedSources] = useState<string[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const filteredSections = useMemo(() => {
    if (!guildFilter) return sections;
    return sections.filter((s) => s.guildId === guildFilter);
  }, [sections, guildFilter]);

  const filteredChannels = useMemo(() => {
    if (!guildFilter) return channels;
    return channels.filter((c) => c.guildId === guildFilter);
  }, [channels, guildFilter]);

  function toggleSource(id: string) {
    setSelectedSources((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (selectedSources.length === 0) {
      setStatus("Pick at least one source channel.");
      return;
    }
    if (originMode === "section" && !originSectionId) {
      setStatus("Pick an origin section.");
      return;
    }
    if (originMode === "channel" && !originChannelId) {
      setStatus("Pick an origin channel.");
      return;
    }

    setLoading(true);
    setStatus(null);

    try {
      const res = await fetch(withBasePath("/api/admin/combine"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(originMode === "section"
            ? { originSectionId }
            : { originChannelId }),
          sourceChannelIds: selectedSources,
          guildId: guildFilter || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Request failed");
      setStatus(data.message);
      onDone?.();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {guilds.length > 0 && (
        <div>
          <label className="block text-sm font-medium mb-2">
            Filter by server / guild
          </label>
          <select
            value={guildFilter}
            onChange={(e) => {
              setGuildFilter(e.target.value);
              setSelectedSources([]);
            }}
            className="w-full bg-[var(--discord-channel)] border border-[#1e1f22] rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-[var(--discord-accent)]"
          >
            <option value="">All servers</option>
            {guilds.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </div>
      )}

      <div>
        <label className="block text-sm font-medium mb-2">Origin mode</label>
        <div className="flex flex-wrap gap-3 text-sm">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="radio"
              name="originMode"
              checked={originMode === "section"}
              onChange={() => setOriginMode("section")}
            />
            Single section
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="radio"
              name="originMode"
              checked={originMode === "channel"}
              onChange={() => setOriginMode("channel")}
            />
            Channel (all sections — multi-section combine)
          </label>
        </div>
        <p className="text-xs text-[var(--discord-muted)] mt-1.5">
          Channel origin assigns each source message to the origin section whose
          time range contains it, so many sections combine in one pass.
        </p>
      </div>

      {originMode === "section" ? (
        <div>
          <label className="block text-sm font-medium mb-2">Origin section</label>
          <select
            value={originSectionId}
            onChange={(e) => setOriginSectionId(e.target.value)}
            className="w-full bg-[var(--discord-channel)] border border-[#1e1f22] rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-[var(--discord-accent)]"
          >
            {filteredSections.length === 0 && (
              <option value="">No sections in filter</option>
            )}
            {filteredSections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s._count.messages.toLocaleString()} msgs)
                {s.guildName ? ` · ${s.guildName}` : ""}
                {s.isCombined ? " · combined" : ""}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <div>
          <label className="block text-sm font-medium mb-2">Origin channel</label>
          <select
            value={originChannelId}
            onChange={(e) => setOriginChannelId(e.target.value)}
            className="w-full bg-[var(--discord-channel)] border border-[#1e1f22] rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-[var(--discord-accent)]"
          >
            {filteredChannels.length === 0 && (
              <option value="">No channels in filter</option>
            )}
            {filteredChannels.map((c) => (
              <option key={c.id} value={c.id}>
                #{c.name} ({c._count.messages.toLocaleString()} msgs)
                {c.guildName ? ` · ${c.guildName}` : ""}
              </option>
            ))}
          </select>
        </div>
      )}

      <div>
        <label className="block text-sm font-medium mb-2">Source channels</label>
        <div className="bg-[var(--discord-sidebar)] rounded-lg max-h-64 overflow-y-auto divide-y divide-black/20">
          {filteredChannels.length === 0 ? (
            <p className="p-4 text-sm text-[var(--discord-muted)]">
              No channels in the database yet. Run /extract first.
            </p>
          ) : (
            filteredChannels.map((c) => (
              <label
                key={c.id}
                className="flex items-center gap-3 px-4 py-2.5 hover:bg-[var(--discord-hover)] cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={selectedSources.includes(c.id)}
                  onChange={() => toggleSource(c.id)}
                  className="rounded"
                />
                <span className="text-sm">#{c.name}</span>
                {c.guildName && (
                  <span className="text-xs text-[var(--discord-muted)]">
                    {c.guildName}
                  </span>
                )}
                <span className="ml-auto text-xs text-[var(--discord-muted)]">
                  {c._count.messages.toLocaleString()} msgs
                </span>
              </label>
            ))
          )}
        </div>
      </div>

      <button
        type="submit"
        disabled={loading}
        className="bg-[var(--discord-accent)] hover:bg-[color-mix(in_srgb,var(--discord-accent)_86%,#000)] disabled:opacity-50 text-heading px-5 py-2.5 rounded font-medium"
      >
        {loading ? "Combining…" : "Combine into origin"}
      </button>

      {status && (
        <p className="text-sm bg-black/20 p-3 rounded text-[var(--discord-muted)]">
          {status}
        </p>
      )}
    </form>
  );
}
