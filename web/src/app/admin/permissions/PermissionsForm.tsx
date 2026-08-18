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

  async function toggle(role: "USER" | "TRUSTED", capability: CapabilityId, allowed: boolean) {
    setMatrix((prev) => ({
      ...prev,
      [role]: { ...prev[role], [capability]: allowed },
    }));
    const res = await fetch(withBasePath("/api/admin/permissions"), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role, capability, allowed }),
    });
    if (!res.ok) {
      setError("Save failed");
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
      {error && <p className="text-sm text-red-400 mb-3">{error}</p>}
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
            <tr key={c.id} className="border-t border-black/20">
              <td className="p-2">{c.label}</td>
              {roles.map((r) => (
                <td key={r.id} className="p-2 text-center">
                  <input
                    type="checkbox"
                    checked={Boolean(matrix[r.id]?.[c.id])}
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
    </div>
  );
}
