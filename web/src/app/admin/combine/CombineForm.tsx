"use client";

import { useState } from "react";

interface SectionOption {
  id: string;
  name: string;
  originChannelId: string;
  isCombined: boolean;
  _count: { messages: number };
}

interface ChannelOption {
  id: string;
  name: string;
  _count: { messages: number };
}

export function CombineForm({
  sections,
  channels,
}: {
  sections: SectionOption[];
  channels: ChannelOption[];
}) {
  const [originId, setOriginId] = useState(sections[0]?.id ?? "");
  const [selectedSources, setSelectedSources] = useState<string[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  function toggleSource(id: string) {
    setSelectedSources((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!originId || selectedSources.length === 0) {
      setStatus("Pick an origin section and at least one source channel.");
      return;
    }

    setLoading(true);
    setStatus(null);

    try {
      const res = await fetch("/api/admin/combine", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          originSectionId: originId,
          sourceChannelIds: selectedSources,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Request failed");
      setStatus(data.message);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div>
        <label className="block text-sm font-medium mb-2">Origin section</label>
        <select
          value={originId}
          onChange={(e) => setOriginId(e.target.value)}
          className="w-full bg-[var(--discord-channel)] border border-[#1e1f22] rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-[var(--discord-accent)]"
        >
          {sections.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({s._count.messages.toLocaleString()} msgs)
              {s.isCombined ? " · combined" : ""}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label className="block text-sm font-medium mb-2">Source channels</label>
        <div className="bg-[var(--discord-sidebar)] rounded-lg max-h-64 overflow-y-auto divide-y divide-black/20">
          {channels.length === 0 ? (
            <p className="p-4 text-sm text-[var(--discord-muted)]">
              No channels in the database yet. Run /extract first.
            </p>
          ) : (
            channels.map((c) => (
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
        className="bg-[var(--discord-accent)] hover:bg-[#4752c4] disabled:opacity-50 text-white px-5 py-2.5 rounded font-medium"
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
