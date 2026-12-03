"use client";
import { withBasePath } from "@/lib/basePath";

import { useState } from "react";

interface Override {
  id: string;
  sectionId: string | null;
  sectionName: string | null;
  nickname: string | null;
  avatarKey: string | null;
  avatarUrl: string | null;
}

interface SectionOption {
  id: string;
  name: string;
}

interface Sample {
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

export function UsersForm() {
  const [userId, setUserId] = useState("");
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  const [sample, setSample] = useState<Sample | null>(null);
  const [overrides, setOverrides] = useState<Override[]>([]);
  const [sections, setSections] = useState<SectionOption[]>([]);

  // Edit form state
  const [editSectionId, setEditSectionId] = useState<string>(""); // "" = global
  const [nickname, setNickname] = useState("");
  const [file, setFile] = useState<File | null>(null);

  async function lookup() {
    if (!userId.trim()) return;
    setLoading(true);
    setStatus(null);
    try {
      const res = await fetch(withBasePath(`/api/admin/users?userId=${encodeURIComponent(userId.trim())}`));
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Lookup failed");
      setSample(data.sample);
      setOverrides(data.overrides || []);
      setSections(data.sections || []);
      if (!data.sample) {
        setStatus("No messages from this user found in the archive yet.");
      }
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
      setSample(null);
      setOverrides([]);
    } finally {
      setLoading(false);
    }
  }

  async function saveNickname() {
    setLoading(true);
    setStatus(null);
    try {
      const res = await fetch(withBasePath("/api/admin/users"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          discordUserId: userId.trim(),
          sectionId: editSectionId || null,
          nickname: nickname.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Save failed");
      setStatus("Nickname saved.");
      await lookup(); // refresh
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function uploadAvatar() {
    if (!file) {
      setStatus("Choose an image first.");
      return;
    }
    setLoading(true);
    setStatus(null);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("discordUserId", userId.trim());
      if (editSectionId) form.append("sectionId", editSectionId);

      const res = await fetch(withBasePath("/api/admin/users/avatar"), {
        method: "POST",
        body: form,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Upload failed");
      setStatus("Avatar uploaded.");
      setFile(null);
      await lookup();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function clearAvatar() {
    setLoading(true);
    setStatus(null);
    try {
      const res = await fetch(withBasePath("/api/admin/users"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          discordUserId: userId.trim(),
          sectionId: editSectionId || null,
          clearAvatar: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Clear failed");
      setStatus("Avatar cleared.");
      await lookup();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function deleteOverride(id: string) {
    if (!confirm("Delete this override?")) return;
    setLoading(true);
    try {
      const res = await fetch(withBasePath(`/api/admin/users?id=${id}`), { method: "DELETE" });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Delete failed");
      }
      setStatus("Override deleted.");
      await lookup();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  // When switching edit target, pre-fill nickname from existing override
  function onEditTargetChange(value: string) {
    setEditSectionId(value);
    const existing = overrides.find((o) =>
      value === "" ? o.sectionId === null : o.sectionId === value
    );
    setNickname(existing?.nickname || "");
  }

  return (
    <div className="space-y-6">
      {/* Lookup */}
      <div className="flex gap-2">
        <input
          type="text"
          value={userId}
          onChange={(e) => setUserId(e.target.value)}
          placeholder="Discord user ID (snowflake)"
          className="flex-1 bg-[var(--discord-channel)] border border-[#1e1f22] rounded-lg px-3 py-2 text-sm font-mono focus:outline-none focus:border-[var(--discord-accent)]"
        />
        <button
          onClick={lookup}
          disabled={loading}
          className="bg-[var(--discord-accent)] hover:bg-[color-mix(in_srgb,var(--discord-accent)_86%,#000)] disabled:opacity-50 text-heading px-4 py-2 rounded font-medium"
        >
          Lookup
        </button>
      </div>

      {status && (
        <p className="text-sm bg-black/20 p-3 rounded text-[var(--discord-muted)]">{status}</p>
      )}

      {sample && (
        <div className="bg-[var(--discord-sidebar)] rounded-lg p-4 flex items-center gap-4">
          {sample.avatarUrl && (
            <img
              src={sample.avatarUrl}
              alt=""
              className="w-12 h-12 rounded-full object-cover"
            />
          )}
          <div>
            <div className="font-medium text-heading">
              {sample.displayName || sample.username}
            </div>
            <div className="text-sm text-[var(--discord-muted)]">
              @{sample.username} · {userId}
            </div>
          </div>
        </div>
      )}

      {/* Existing overrides */}
      {overrides.length > 0 && (
        <div className="bg-[var(--discord-sidebar)] rounded-lg overflow-hidden overflow-x-auto">
          <div className="px-4 py-2 text-xs font-semibold uppercase tracking-wide text-[var(--discord-muted)] bg-black/20">
            Current overrides
          </div>
          <ul className="divide-y divide-black/20">
            {overrides.map((o) => (
              <li key={o.id} className="flex items-center gap-3 px-4 py-3">
                {o.avatarUrl ? (
                  <img src={o.avatarUrl} alt="" className="w-8 h-8 rounded-full object-cover" />
                ) : (
                  <div className="w-8 h-8 rounded-full bg-[var(--discord-channel)]" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">
                    {o.nickname || <span className="text-[var(--discord-muted)]">(no nick)</span>}
                  </div>
                  <div className="text-xs text-[var(--discord-muted)]">
                    {o.sectionId ? `Section: ${o.sectionName}` : "Global"}
                  </div>
                </div>
                <button
                  onClick={() => deleteOverride(o.id)}
                  className="text-xs text-red-400 hover:text-red-300"
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Edit form – only show after a successful lookup */}
      {(sample || overrides.length > 0) && (
        <div className="bg-[var(--discord-sidebar)] rounded-lg p-4 space-y-4">
          <h2 className="font-medium text-heading">Edit override</h2>

          <div>
            <label className="block text-xs text-[var(--discord-muted)] mb-1">
              Scope
            </label>
            <select
              value={editSectionId}
              onChange={(e) => onEditTargetChange(e.target.value)}
              className="w-full bg-[var(--discord-channel)] border border-[#1e1f22] rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-[var(--discord-accent)]"
            >
              <option value="">Global (all sections)</option>
              {sections.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs text-[var(--discord-muted)] mb-1">
              Nickname
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="Leave empty to clear"
                className="flex-1 bg-[var(--discord-channel)] border border-[#1e1f22] rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-[var(--discord-accent)]"
              />
              <button
                onClick={saveNickname}
                disabled={loading}
                className="bg-[var(--discord-accent)] hover:bg-[color-mix(in_srgb,var(--discord-accent)_86%,#000)] disabled:opacity-50 text-heading px-4 py-2 rounded text-sm"
              >
                Save nick
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs text-[var(--discord-muted)] mb-1">
              Custom avatar
            </label>
            <div className="flex flex-wrap gap-2 items-center">
              <input
                type="file"
                accept="image/*"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                className="text-sm"
              />
              <button
                onClick={uploadAvatar}
                disabled={loading || !file}
                className="bg-green-700 hover:bg-green-600 disabled:opacity-50 text-white px-4 py-2 rounded text-sm"
              >
                Upload
              </button>
              <button
                onClick={clearAvatar}
                disabled={loading}
                className="text-sm text-[var(--discord-muted)] hover:text-heading"
              >
                Clear avatar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
