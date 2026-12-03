"use client";
import { withBasePath } from "@/lib/basePath";

import { useCallback, useEffect, useState } from "react";
import { ROLE_LABELS, ROLE_TOOLTIPS } from "@/lib/roles";
import type { AppRole } from "@prisma/client";

interface RoleInfo {
  id: AppRole;
  label: string;
  tooltip: string;
}

interface UserRow {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  bannerUrl: string | null;
  role: AppRole;
  isEnvAdmin: boolean;
  lastSignInAt: string;
}

interface PresetRow {
  id: string;
  discordUserId: string;
  role: AppRole;
  note: string | null;
  createdById: string;
  createdAt: string;
  revokedAt: string | null;
  consumedAt: string | null;
}

export function MembersForm() {
  const [tab, setTab] = useState<"users" | "presets">("users");
  const [q, setQ] = useState("");
  const [roles, setRoles] = useState<RoleInfo[]>([]);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [presets, setPresets] = useState<PresetRow[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Preset form
  const [presetId, setPresetId] = useState("");
  const [presetRole, setPresetRole] = useState<AppRole>("TRUSTED");
  const [presetNote, setPresetNote] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(withBasePath(`/api/admin/members?q=${encodeURIComponent(q)}`));
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Load failed");
      setRoles(data.roles || []);
      setUsers(data.users || []);
      setPresets(data.presets || []);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [q]);

  useEffect(() => {
    void load();
  }, [load]);

  async function setRole(targetId: string, role: AppRole, confirmDemote = false) {
    setStatus(null);
    try {
      const res = await fetch(withBasePath("/api/admin/members"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "setRole",
          targetId,
          role,
          confirmDemote,
        }),
      });
      const data = await res.json();
      if (data.needsConfirm) {
        if (
          confirm(
            "Demote this Administrator? They will lose admin access (unless listed in ADMIN_USER_IDS)."
          )
        ) {
          await setRole(targetId, role, true);
        }
        return;
      }
      if (!res.ok) throw new Error(data.error || "Failed");
      setStatus("Role updated.");
      await load();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  }

  async function createPreset() {
    setStatus(null);
    try {
      const res = await fetch(withBasePath("/api/admin/members"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "createPreset",
          discordUserId: presetId.trim(),
          role: presetRole,
          note: presetNote.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed");
      setStatus("Preset saved.");
      setPresetId("");
      setPresetNote("");
      await load();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  }

  async function revokePreset(id: string) {
    if (!confirm("Revoke this role preset?")) return;
    try {
      const res = await fetch(withBasePath("/api/admin/members"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "revokePreset", id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed");
      setStatus("Preset revoked.");
      await load();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 items-center">
        <button
          type="button"
          onClick={() => setTab("users")}
          className={`px-3 py-1.5 rounded text-sm ${
            tab === "users"
              ? "bg-[var(--discord-accent)] text-heading"
              : "bg-[var(--discord-sidebar)] text-[var(--discord-muted)]"
          }`}
        >
          Signed-in users
        </button>
        <button
          type="button"
          onClick={() => setTab("presets")}
          className={`px-3 py-1.5 rounded text-sm ${
            tab === "presets"
              ? "bg-[var(--discord-accent)] text-heading"
              : "bg-[var(--discord-sidebar)] text-[var(--discord-muted)]"
          }`}
        >
          Presets (never signed in)
        </button>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search username or ID"
          className="ml-auto bg-[var(--discord-channel)] border border-[#1e1f22] rounded-lg px-3 py-1.5 text-sm w-56 focus:outline-none focus:border-[var(--discord-accent)]"
        />
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="text-sm text-[var(--discord-muted)] hover:text-heading"
        >
          Refresh
        </button>
      </div>

      {status && (
        <p className="text-sm bg-black/20 p-3 rounded text-[var(--discord-muted)]">
          {status}
        </p>
      )}

      {tab === "users" && (
        <div className="bg-[var(--discord-sidebar)] rounded-lg overflow-hidden overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-[var(--discord-muted)] bg-black/20">
                <th className="px-4 py-2">User</th>
                <th className="px-4 py-2">Role</th>
                <th className="px-4 py-2 hidden md:table-cell">Last sign-in</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/20">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      {u.avatarUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={u.avatarUrl}
                          alt=""
                          className="w-10 h-10 rounded-full object-cover"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-full bg-[var(--discord-channel)]" />
                      )}
                      <div className="min-w-0">
                        <div className="font-medium text-heading truncate">
                          {u.displayName || u.username}
                        </div>
                        <div className="text-xs text-[var(--discord-muted)] font-mono truncate">
                          @{u.username} · {u.id}
                        </div>
                        <div
                          className="mt-1 h-2 w-24 rounded"
                          style={{
                            background: u.bannerUrl
                              ? `url(${u.bannerUrl}) center/cover`
                              : "#3a3c41",
                          }}
                          title={u.bannerUrl ? "Banner" : "No banner"}
                        />
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <select
                      value={u.role}
                      disabled={u.isEnvAdmin}
                      title={
                        ROLE_TOOLTIPS[u.role] ||
                        roles.find((r) => r.id === u.role)?.tooltip
                      }
                      onChange={(e) =>
                        // SAFETY: options are rendered from APP_ROLES / the
                        // server's roles list, so the select value is a valid AppRole.
                        void setRole(u.id, e.target.value as AppRole)
                      }
                      className="bg-[var(--discord-channel)] border border-[#1e1f22] rounded px-2 py-1 text-sm focus:outline-none focus:border-[var(--discord-accent)]"
                    >
                      {(roles.length
                        ? roles
                        : // SAFETY: ROLE_LABELS is keyed by AppRole, so its keys
                          // are exactly the valid AppRole values.
                          (Object.keys(ROLE_LABELS) as AppRole[]).map((id) => ({
                            id,
                            label: ROLE_LABELS[id],
                            tooltip: ROLE_TOOLTIPS[id],
                          }))
                      ).map((r) => (
                        <option key={r.id} value={r.id} title={r.tooltip}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                    {u.isEnvAdmin && (
                      <div className="text-[10px] text-[var(--discord-muted)] mt-1">
                        Locked by ADMIN_USER_IDS
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-[var(--discord-muted)] hidden md:table-cell">
                    {new Date(u.lastSignInAt).toLocaleString()}
                  </td>
                </tr>
              ))}
              {users.length === 0 && (
                <tr>
                  <td
                    colSpan={3}
                    className="px-4 py-6 text-center text-[var(--discord-muted)]"
                  >
                    No signed-in users yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === "presets" && (
        <div className="space-y-4">
          <div className="bg-[var(--discord-sidebar)] rounded-lg p-4 space-y-3">
            <h2 className="font-medium text-heading">Add role preset</h2>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={presetId}
                onChange={(e) => setPresetId(e.target.value)}
                placeholder="Discord user ID"
                className="flex-1 min-w-[180px] bg-[var(--discord-channel)] border border-[#1e1f22] rounded-lg px-3 py-2 text-sm font-mono focus:outline-none focus:border-[var(--discord-accent)]"
              />
              <select
                value={presetRole}
                onChange={(e) =>
                  // SAFETY: options are rendered from ROLE_LABELS keys (AppRole
                  // values), so the select value is a valid AppRole.
                  setPresetRole(e.target.value as AppRole)
                }
                title={ROLE_TOOLTIPS[presetRole]}
                className="bg-[var(--discord-channel)] border border-[#1e1f22] rounded-lg px-3 py-2 text-sm"
              >
                {
                  // SAFETY: ROLE_LABELS is keyed by AppRole, so its keys are
                  // exactly the valid AppRole values.
                  (Object.keys(ROLE_LABELS) as AppRole[]).map((r) => (
                    <option key={r} value={r} title={ROLE_TOOLTIPS[r]}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))
                }
              </select>
              <input
                type="text"
                value={presetNote}
                onChange={(e) => setPresetNote(e.target.value)}
                placeholder="Note (optional)"
                className="flex-1 min-w-[140px] bg-[var(--discord-channel)] border border-[#1e1f22] rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-[var(--discord-accent)]"
              />
              <button
                type="button"
                onClick={() => void createPreset()}
                className="bg-[var(--discord-accent)] hover:bg-[color-mix(in_srgb,var(--discord-accent)_86%,#000)] text-heading px-4 py-2 rounded text-sm"
              >
                Save preset
              </button>
            </div>
          </div>

          <ul className="bg-[var(--discord-sidebar)] rounded-lg divide-y divide-black/20">
            {presets.map((p) => (
              <li
                key={p.id}
                className="px-4 py-3 flex flex-wrap items-center gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-mono text-sm text-heading">
                    {p.discordUserId}
                  </div>
                  <div className="text-xs text-[var(--discord-muted)]">
                    {ROLE_LABELS[p.role]}
                    {p.note ? ` · ${p.note}` : ""}
                    {p.consumedAt
                      ? " · consumed"
                      : p.revokedAt
                        ? " · revoked"
                        : " · active"}
                  </div>
                </div>
                {!p.revokedAt && !p.consumedAt && (
                  <button
                    type="button"
                    onClick={() => void revokePreset(p.id)}
                    className="text-xs text-red-400 hover:text-red-300"
                  >
                    Revoke
                  </button>
                )}
              </li>
            ))}
            {presets.length === 0 && (
              <li className="px-4 py-6 text-center text-[var(--discord-muted)] text-sm">
                No presets yet.
              </li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
