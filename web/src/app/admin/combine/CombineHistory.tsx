"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { withBasePath } from "@/lib/basePath";
import { LocalTime } from "@/components/LocalTime";
import type { CombineActionDetail } from "@/lib/combineLog";

interface HistoryAction {
  id: string;
  createdAt: string;
  actorId: string | null;
  actorName: string | null;
  originMode: string;
  originSectionId: string | null;
  originSectionName: string | null;
  originChannelId: string | null;
  originChannelName: string | null;
  guildName: string | null;
  sourceChannels: { id: string; name: string; messages: number }[] | null;
  assigned: number;
  mappedMessages: number;
  sectionsTouched: number;
  gapsFound: number;
  detail: CombineActionDetail | null;
  undoneAt: string | null;
  undoneBy: string | null;
}

const card = "bg-[var(--discord-sidebar)] rounded-lg";

function fmt(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Combine audit log + one-click undo for each run. */
export function CombineHistory({ version = 0 }: { version?: number }) {
  const [actions, setActions] = useState<HistoryAction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(withBasePath("/api/admin/combine"), {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Request failed");
      setActions(data.actions ?? []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, version]);

  async function undo(action: HistoryAction) {
    const ok = window.confirm(
      `Undo this combine?\n\n` +
        `${fmt(action.createdAt)} · ${
          action.originMode === "channel"
            ? `channel #${action.originChannelName ?? action.originChannelId}`
            : `section "${action.originSectionName ?? action.originSectionId}"`
        }\n` +
        `from ${(action.sourceChannels ?? [])
          .map((c) => `#${c.name}`)
          .join(", ") || "(none)"}\n` +
        `${action.mappedMessages.toLocaleString()} message(s) go back where they were.`
    );
    if (!ok) return;

    setBusyId(action.id);
    setStatus(null);
    try {
      const res = await fetch(withBasePath("/api/admin/combine/undo"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actionId: action.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Undo failed");
      setStatus(data.message);
      await load();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="mt-10">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-base font-semibold text-heading">Combine history</h2>
        <button
          type="button"
          onClick={() => void load()}
          className="text-xs text-[var(--discord-muted)] hover:text-heading"
        >
          {loading ? "Loading…" : "Refresh"}
        </button>
      </div>

      {status && (
        <p className="text-sm bg-black/20 p-3 rounded text-[var(--discord-muted)] mb-3">
          {status}
        </p>
      )}
      {error && (
        <p className="text-sm bg-black/20 p-3 rounded text-red-400 mb-3">
          {error}
        </p>
      )}

      {actions.length === 0 && !loading ? (
        <p className={`${card} p-4 text-sm text-[var(--discord-muted)]`}>
          No combine runs recorded yet. Every run from now on is logged here with
          the channels it used, the messages it moved and the gaps it left — and
          can be undone.
        </p>
      ) : (
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-[var(--discord-muted)]">
                <th className="px-3 py-2 font-medium">When</th>
                <th className="px-3 py-2 font-medium">Origin</th>
                <th className="px-3 py-2 font-medium">Sources</th>
                <th className="px-3 py-2 font-medium text-right">Moved</th>
                <th className="px-3 py-2 font-medium text-right">Gaps</th>
                <th className="px-3 py-2 font-medium">By</th>
                <th className="px-3 py-2 font-medium" />
              </tr>
            </thead>
            <tbody>
              {actions.map((a) => {
                const undone = Boolean(a.undoneAt);
                return (
                  <Fragment key={a.id}>
                    <tr className="border-t border-[var(--discord-line)] align-top">
                      <td className="px-3 py-2 whitespace-nowrap">
                        <LocalTime iso={a.createdAt} fallback="—" />
                        {a.guildName && (
                          <div className="text-xs text-[var(--discord-muted)]">
                            {a.guildName}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        {a.originMode === "channel"
                          ? `#${a.originChannelName ?? a.originChannelId}`
                          : a.originSectionName ?? a.originSectionId}
                        <div className="text-xs text-[var(--discord-muted)]">
                          {a.originMode === "channel"
                            ? `${a.sectionsTouched} section(s)`
                            : "single section"}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        {(a.sourceChannels ?? []).map((c) => `#${c.name}`).join(", ") ||
                          "—"}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {a.mappedMessages.toLocaleString()}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {a.gapsFound > 0 ? (
                          <span className="text-amber-400">
                            {a.gapsFound.toLocaleString()}
                          </span>
                        ) : (
                          "0"
                        )}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap text-[var(--discord-muted)]">
                        {a.actorName ?? a.actorId ?? "unknown"}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap text-right">
                        <button
                          type="button"
                          onClick={() =>
                            setExpanded(expanded === a.id ? null : a.id)
                          }
                          className="text-xs text-[var(--discord-muted)] hover:text-heading mr-3"
                        >
                          {expanded === a.id ? "Hide" : "Details"}
                        </button>
                        {undone ? (
                          <span
                            className="text-xs text-[var(--discord-muted)]"
                            title={`undone by ${a.undoneBy ?? "unknown"}`}
                          >
                            Undone
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={busyId === a.id || a.mappedMessages === 0}
                            onClick={() => void undo(a)}
                            className="text-xs px-2 py-1 rounded border border-[var(--discord-accent)] text-[var(--discord-accent)] hover:bg-[var(--discord-accent)] hover:text-white disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[var(--discord-accent)]"
                          >
                            {busyId === a.id ? "Undoing…" : "Undo"}
                          </button>
                        )}
                      </td>
                    </tr>
                    {expanded === a.id && (
                      <tr className="bg-black/20">
                        <td colSpan={7} className="px-3 py-3">
                          <ActionDetail action={a} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex gap-2">
      <span className="text-[var(--discord-muted)] min-w-[9rem]">{label}</span>
      <span className="break-all">{value}</span>
    </div>
  );
}

function ActionDetail({ action }: { action: HistoryAction }) {
  const d = action.detail;
  const diag = d?.diagnostics;
  const sections = (d?.sections ?? []).filter((s) => s.assigned > 0);

  return (
    <div className="text-xs space-y-1.5">
      <Row label="Action id" value={action.id} />
      <Row
        label="Ran at"
        value={`${new Date(action.createdAt).toISOString()} (UTC) · ${fmt(
          action.createdAt
        )} local`}
      />
      <Row label="Mode" value={action.originMode} />
      <Row
        label="Window"
        value={
          diag?.window
            ? `${diag.window.from} → ${diag.window.to}`
            : "—"
        }
      />
      <Row
        label="Candidate scan"
        value={
          diag
            ? `${diag.candidatesScanned} row(s) in window · ${diag.skippedAlreadyInOrigin} already in origin · ${diag.droppedInGaps} unmatched`
            : "—"
        }
      />
      <Row
        label="Writes"
        value={
          diag
            ? `${diag.assignments} planned · ${diag.updatesApplied} applied · ${diag.auditRows} rollback row(s) · ${diag.durationMs} ms`
            : "—"
        }
      />
      <Row
        label="Ranges"
        value={
          diag
            ? `${diag.rangesBuilt} section range(s) from ${diag.originSections} origin section(s)`
            : "—"
        }
      />
      {diag?.error && (
        <Row
          label="Error"
          value={<span className="text-red-400">{diag.error}</span>}
        />
      )}
      {(diag?.skippedSections?.length ?? 0) > 0 && (
        <div>
          <div className="text-[var(--discord-muted)]">Sections skipped</div>
          <ul className="list-disc ml-5">
            {diag?.skippedSections.map((s) => (
              <li key={s.sectionId}>
                {s.name}: {s.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
      {sections.length > 0 && (
        <div>
          <div className="text-[var(--discord-muted)]">
            Messages per section ({sections.length})
          </div>
          <ul className="ml-1 space-y-0.5">
            {sections.map((s) => (
              <li key={s.sectionId}>
                {s.name}: {s.assigned.toLocaleString()} moved
                {s.startTime && s.endTime
                  ? ` · range ${s.startTime} → ${s.endTime}`
                  : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
      {(d?.gaps?.length ?? 0) > 0 && (
        <div>
          <div className="text-[var(--discord-muted)]">
            Gaps left alone ({d?.gaps.length})
          </div>
          <ul className="ml-1 space-y-0.5">
            {d?.gaps.map((g) => (
              <li key={`${g.previousSectionId}-${g.nextSectionId}`}>
                {g.previousSectionName} → {g.nextSectionName}:{" "}
                {g.messages.toLocaleString()} message(s) between {g.from} and{" "}
                {g.to}
              </li>
            ))}
          </ul>
        </div>
      )}
      {(d?.sources?.length ?? 0) > 0 && (
        <div>
          <div className="text-[var(--discord-muted)]">Sources</div>
          <ul className="ml-1 space-y-0.5">
            {d?.sources.map((s) => (
              <li key={s.id}>
                #{s.name}: {s.messagesInWindow.toLocaleString()} in window of{" "}
                {s.messages.toLocaleString()} archived
              </li>
            ))}
          </ul>
        </div>
      )}
      {d?.undo && (
        <Row
          label="Undo"
          value={
            `${d.undo.restored} restored · ${d.undo.skippedChanged} skipped (moved later) · ` +
            `${d.undo.sectionsRestored} section(s) un-flagged` +
            (d.undo.sectionsKeptCombined.length > 0
              ? ` · kept combined: ${d.undo.sectionsKeptCombined.length}`
              : "") +
            ` · by ${d.undo.by ?? "unknown"}`
          }
        />
      )}
    </div>
  );
}
