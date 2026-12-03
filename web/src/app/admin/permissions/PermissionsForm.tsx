"use client";

import { useEffect, useState } from "react";
import { withBasePath } from "@/lib/basePath";
import type { CapabilityId } from "@/lib/capabilities";

type Matrix = Record<string, Record<string, boolean>>;

export function PermissionsForm() {
  const [capabilities, setCapabilities] = useState<
    { id: string; label: string }[]
  >([]);
  const [matrix, setMatrix] = useState<Matrix>({});
  const [error, setError] = useState<string | null>(null);

  async function load() {
    const res = await fetch(withBasePath("/api/admin/permissions"));
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Failed to load");
      return;
    }
    setCapabilities(data.capabilities || []);
    setMatrix(data.matrix || {});
  }

  useEffect(() => {
    void load();
  }, []);

  /**
   * Changes wait here until Save: a stray click on a permission grid should not
   * take effect for every member the moment it lands.
   */
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const pendingCount = Object.keys(pending).length;

  function toggle(role: "USER" | "TRUSTED", capability: CapabilityId, allowed: boolean) {
    const key = `${role}|${capability}`;
    setPending((prev) => {
      const next = { ...prev };
      if (Boolean(matrix[role]?.[capability]) === allowed) delete next[key];
      else next[key] = allowed;
      return next;
    });
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      for (const [key, allowed] of Object.entries(pending)) {
        const [role, capability] = key.split("|");
        const res = await fetch(withBasePath("/api/admin/permissions"), {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role, capability, allowed }),
        });
        if (!res.ok) throw new Error("Save failed");
      }
      setPending({});
    } catch {
      setError("Some changes could not be saved. The grid shows what is stored now.");
      setPending({});
    } finally {
      setSaving(false);
      void load();
    }
  }

  const roles = [
    { id: "USER" as const, label: "User", editable: true },
    { id: "TRUSTED" as const, label: "Trusted", editable: true },
    { id: "ADMINISTRATOR" as const, label: "Administrator", editable: false },
  ];

  return (
    <div className="overflow-x-auto">
      {error && <p className="text-sm text-[var(--discord-bad)] mb-3">{error}</p>}
      <table className="w-full text-sm border-collapse">
        <thead>
          <tr>
            <th className="text-left p-2 text-[var(--discord-muted)]">Capability</th>
            {roles.map((r) => (
              <th key={r.id} className="p-2 text-heading font-medium">
                {r.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {capabilities.map((c) => (
            <tr key={c.id} className="border-t border-[var(--discord-line)]">
              <td className="p-2">{c.label}</td>
              {roles.map((r) => (
                <td key={r.id} className="p-2 text-center">
                  <input
                    type="checkbox"
                    checked={
                      pending[`${r.id}|${c.id}`] ?? Boolean(matrix[r.id]?.[c.id])
                    }
                    aria-label={`${c.label} for ${r.label}`}
                    className="w-4 h-4 accent-[var(--discord-accent)]"
                    disabled={!r.editable}
                    onChange={(e) => {
                      if (r.id === "ADMINISTRATOR") return;
                      void toggle(r.id, c.id as CapabilityId, e.target.checked);
                    }}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {pendingCount > 0 && (
        <div
          role="status"
          className="sticky bottom-4 mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-[var(--discord-line)] bg-[var(--discord-raise)] px-4 py-2.5 shadow-[0_8px_24px_rgba(0,0,0,0.25)]"
        >
          <span className="flex-1 text-sm">
            {pendingCount} unsaved {pendingCount === 1 ? "change" : "changes"}
          </span>
          <button type="button" className="btn" disabled={saving} onClick={() => setPending({})}>
            Discard
          </button>
          <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void save()}>
            {saving ? "Saving…" : "Save changes"}
          </button>
        </div>
      )}
    </div>
  );
}
