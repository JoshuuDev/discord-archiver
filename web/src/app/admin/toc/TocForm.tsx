"use client";

import { useState } from "react";

interface ParsedSection {
  name: string;
  messageId: string | null;
  channelId: string | null;
  guildId: string | null;
  rawLink: string | null;
  warning?: string;
}

function parseToc(text: string): ParsedSection[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const linkRegex =
    /https:\/\/(?:ptb\.|canary\.)?discord\.com\/channels\/(\d+)\/(\d+)\/(\d+)/i;
  const titleRegex = /^(Session\s+\d+|Chapter\s+\d+|Part\s+\d+)[^\n(]*(\([^)]+\))?/i;

  const sections: ParsedSection[] = [];
  let pendingTitle: string | null = null;

  for (const line of lines) {
    const linkMatch = line.match(linkRegex);
    const titleMatch = line.match(titleRegex);

    if (titleMatch && linkMatch) {
      // "Session 1 (Title): https://..."
      const name = titleMatch[0].replace(/:\s*$/, "").trim();
      sections.push({
        name,
        guildId: linkMatch[1],
        channelId: linkMatch[2],
        messageId: linkMatch[3],
        rawLink: linkMatch[0],
      });
      pendingTitle = null;
    } else if (titleMatch && !linkMatch) {
      pendingTitle = titleMatch[0].trim();
    } else if (linkMatch && pendingTitle) {
      sections.push({
        name: pendingTitle,
        guildId: linkMatch[1],
        channelId: linkMatch[2],
        messageId: linkMatch[3],
        rawLink: linkMatch[0],
      });
      pendingTitle = null;
    } else if (linkMatch) {
      sections.push({
        name: `Untitled (${linkMatch[3].slice(-6)})`,
        guildId: linkMatch[1],
        channelId: linkMatch[2],
        messageId: linkMatch[3],
        rawLink: linkMatch[0],
        warning: "No title found before this link",
      });
    } else if (titleMatch) {
      sections.push({
        name: titleMatch[0].trim(),
        guildId: null,
        channelId: null,
        messageId: null,
        rawLink: null,
        warning: "No Discord message link provided",
      });
    }
  }

  if (pendingTitle) {
    sections.push({
      name: pendingTitle,
      guildId: null,
      channelId: null,
      messageId: null,
      rawLink: null,
      warning: "No Discord message link provided",
    });
  }

  return sections;
}

export function TocForm() {
  const [text, setText] = useState("");
  const [parsed, setParsed] = useState<ParsedSection[] | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  function handleParse() {
    const result = parseToc(text);
    setParsed(result);
    setStatus(null);
  }

  async function handleSubmit() {
    if (!parsed) return;
    setStatus("Creating sections and assigning messages…");
    try {
      const res = await fetch("/api/admin/toc", {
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

  return (
    <div className="space-y-4">
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={12}
        placeholder={`Session 87 (Arrival)
https://discord.com/channels/<server-id>/<channel-id>/<message-id>

Session 88 (88 - The Thirteen Great Families)
https://discord.com/channels/<server-id>/<channel-id>/<message-id>`}
        className="w-full bg-[var(--discord-channel)] border border-[#1e1f22] rounded-lg p-3 text-sm font-mono text-[var(--discord-text)] focus:outline-none focus:border-[var(--discord-accent)]"
      />

      <div className="flex gap-3">
        <button
          onClick={handleParse}
          className="bg-[var(--discord-accent)] hover:bg-[#4752c4] text-white px-4 py-2 rounded font-medium"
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
        <p className="text-sm text-[var(--discord-muted)] bg-black/20 p-3 rounded">{status}</p>
      )}

      {parsed && (
        <div className="bg-[var(--discord-sidebar)] rounded-lg overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-black/20 text-[var(--discord-muted)]">
              <tr>
                <th className="text-left p-3">Section name</th>
                <th className="text-left p-3">Message ID</th>
                <th className="text-left p-3">Notes</th>
              </tr>
            </thead>
            <tbody>
              {parsed.map((s, i) => (
                <tr key={i} className="border-t border-black/20">
                  <td className="p-3 font-medium">{s.name}</td>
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
