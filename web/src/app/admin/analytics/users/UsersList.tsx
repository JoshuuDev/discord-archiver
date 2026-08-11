"use client";
import { withBasePath } from "@/lib/basePath";
import Link from "next/link";
import { useEffect, useState } from "react";

interface UserRow {
  id: string;
  username: string;
  displayName: string | null;
  role: string;
  lastSignInAt: string;
  sectionsViewed: number;
  totalViews: number;
  searches: number;
  events: number;
}

export function UsersList() {
  const [data, setData] = useState<{ totalSections: number; users: UserRow[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(withBasePath("/api/admin/analytics/users"));
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Failed to load users");
        if (!cancelled) setData(json);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load users");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) {
    return (
      <div className="bg-[var(--discord-sidebar)] rounded-lg p-4 text-sm text-red-400">
        Failed to load users: {error}
      </div>
    );
  }
  if (!data) {
    return (
      <div className="bg-[var(--discord-sidebar)] rounded-lg p-4 text-sm text-[var(--discord-muted)]">
        Loading users…
      </div>
    );
  }
  if (data.users.length === 0) {
    return (
      <div className="bg-[var(--discord-sidebar)] rounded-lg p-4 text-sm text-[var(--discord-muted)]">
        No signed-in users yet.
      </div>
    );
  }

  return (
    <div className="bg-[var(--discord-sidebar)] rounded-lg overflow-hidden">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs uppercase tracking-wide text-[var(--discord-muted)] border-b border-black/20">
            <th className="px-4 py-2.5">User</th>
            <th className="px-4 py-2.5">Role</th>
            <th className="px-4 py-2.5 text-right">Sections read</th>
            <th className="px-4 py-2.5 text-right">Views</th>
            <th className="px-4 py-2.5 text-right">Searches</th>
            <th className="px-4 py-2.5 text-right">Events</th>
            <th className="px-4 py-2.5">Last sign-in</th>
          </tr>
        </thead>
        <tbody>
          {data.users.map((u) => (
            <tr
              key={u.id}
              className="border-b border-black/10 last:border-0 hover:bg-[var(--discord-hover)]"
            >
              <td className="px-4 py-2.5">
                <Link
                  href={`/admin/analytics/users/${u.id}`}
                  className="text-[var(--discord-accent)] hover:underline font-medium"
                >
                  {u.displayName || u.username || u.id.slice(0, 8)}
                </Link>
                <span className="block text-xs text-[var(--discord-muted)]">{u.username || u.id}</span>
              </td>
              <td className="px-4 py-2.5 text-[var(--discord-muted)]">{u.role}</td>
              <td className="px-4 py-2.5 text-right tabular-nums">
                {u.sectionsViewed}
                <span className="text-[var(--discord-muted)]"> / {data.totalSections}</span>
              </td>
              <td className="px-4 py-2.5 text-right tabular-nums">{u.totalViews}</td>
              <td className="px-4 py-2.5 text-right tabular-nums">{u.searches}</td>
              <td className="px-4 py-2.5 text-right tabular-nums">{u.events}</td>
              <td className="px-4 py-2.5 text-[var(--discord-muted)]">
                {new Date(u.lastSignInAt).toLocaleDateString()}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
