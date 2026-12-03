"use client";
import { withBasePath } from "@/lib/basePath";

import { useMemo, useState } from "react";
import { parseToc, type ParsedSection } from "@/lib/toc";

export function TocForm({
  guildNames = {},
}: {
  /** Optional map of guildId → display name from DB */
  guildNames?: Record<string, string>;
}) {
  const [text, setText] = useState("");
  const [parsed, setParsed] = useState<ParsedSection[] | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const guildSummary = useMemo(() => {
    if (!parsed) return null;
    const ids = [
      ...new Set(
        parsed.map((s) => s.guildId).filter((id): id is string => Boolean(id))
      ),
    ];
    return ids;
  }, [parsed]);

  function handleParse() {
    const result = parseToc(text);
    setParsed(result);
    setStatus(null);
  }

  async function handleSubmit() {
    if (!parsed) return;
    setStatus("Creating sections and assigning messages…");
    try {
      const res = await fetch(withBasePath("/api/admin/toc"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sections: parsed }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || (await res.text()));
      const skippedNote =
        data.skipped?.length > 0
          ? ` Skipped ${data.skipped.length} (no link).`
          : "";
      setStatus((data.message || "Done.") + skippedNote);
    } catch (err) {
      setStatus(`Error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  function guildLabel(guildId: string | null) {
    if (!guildId) return "—";
    const name = guildNames[guildId];
    return name ? `${name}` : guildId;
  }

  return (
    <div className="space-y-4">
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={12}
        placeholder={`Session 1 (Introduction)
https://discord.com/channels/<server-id>/<channel-id>/<message-id>

Private Session 1 (Side Story)
https://discord.com/channels/<server-id>/<channel-id>/<message-id>

INTERMISSION #1
https://discord.com/channels/<server-id>/<channel-id>/<message-id>

Session 118.5 (Halfway)
https://discord.com/channels/<server-id>/<channel-id>/<message-id>`}
        className="w-full bg-[var(--discord-channel)] border border-[#1e1f22] rounded-lg p-3 text-sm font-mono text-[var(--discord-text)] focus:outline-none focus:border-[var(--discord-accent)]"
      />

      <div className="flex gap-3">
        <button
          onClick={handleParse}
          className="bg-[var(--discord-accent)] hover:bg-[color-mix(in_srgb,var(--discord-accent)_86%,#000)] text-heading px-4 py-2 rounded font-medium"
        >
          Parse TOC
        </button>
        {parsed && parsed.some((s) => s.messageId) && (
          <button
            onClick={handleSubmit}
            className="bg-green-700 hover:bg-green-600 text-white px-4 py-2 rounded font-medium"
          >
            Create sections & assign messages
          </button>
        )}
      </div>

      {status && (
        <p className="text-sm text-[var(--discord-muted)] bg-black/20 p-3 rounded">
          {status}
        </p>
      )}

      {parsed && guildSummary && guildSummary.length > 1 && (
        <p className="text-sm text-amber-400 bg-amber-950/30 p-3 rounded">
          This TOC references {guildSummary.length} different guilds/servers.
          Sections will be created for each; message assignment runs per
          channel. Assign them to chapters in the Chapter Editor afterward.
        </p>
      )}

      {parsed && (
        <div className="bg-[var(--discord-sidebar)] rounded-lg overflow-hidden overflow-x-auto">
          <table className="w-full text-sm min-w-[40rem]">
            <thead className="bg-black/20 text-[var(--discord-muted)]">
              <tr>
                <th className="text-left p-3 w-12">#</th>
                <th className="text-left p-3">Section name</th>
                <th className="text-left p-3">Guild</th>
                <th className="text-left p-3">Channel</th>
                <th className="text-left p-3">Message ID</th>
                <th className="text-left p-3">Notes</th>
              </tr>
            </thead>
            <tbody>
              {parsed.map((s) => (
                <tr key={s.order} className="border-t border-[var(--discord-line)]">
                  <td className="p-3 text-[var(--discord-muted)] tabular-nums">
                    {s.order + 1}
                  </td>
                  <td className="p-3 font-medium">{s.name}</td>
                  <td
                    className="p-3 font-mono text-xs text-[var(--discord-muted)] max-w-[10rem] truncate"
                    title={s.guildId || undefined}
                  >
                    {guildLabel(s.guildId)}
                  </td>
                  <td className="p-3 font-mono text-xs text-[var(--discord-muted)]">
                    {s.channelId || "—"}
                  </td>
                  <td className="p-3 font-mono text-xs">
                    {s.messageId || "—"}
                  </td>
                  <td className="p-3 text-amber-400 text-xs">
                    {s.warning || ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
