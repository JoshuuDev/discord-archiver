/**
 * Types + helpers for the combine tool's audit log (CombineAction rows).
 *
 * Everything a combine run learned while executing is stored in `detail` so a
 * past run can be diagnosed without re-deriving the state it saw. Values are
 * plain JSON (ISO strings, not Date) — Prisma Json columns and the history UI
 * both read them directly.
 */

export const COMBINE_DETAIL_VERSION = 1;

/** One origin section as it looked when the run executed. */
export type CombineSectionSnapshot = {
  sectionId: string;
  name: string;
  order: number;
  /** Range derived from the section's existing messages (ISO), null if empty. */
  startTime: string | null;
  endTime: string | null;
  existingMessages: number;
  /** Messages this run assigned into the section. */
  assigned: number;
  isCombinedBefore: boolean;
  isCombinedAfter: boolean;
};

/** A span between two origin sessions where source messages were dropped. */
export type CombineGapSnapshot = {
  previousSectionId: string;
  previousSectionName: string | null;
  nextSectionId: string;
  nextSectionName: string | null;
  from: string;
  to: string;
  /** Source messages that fell inside this gap. */
  messages: number;
};

/** One picked source channel, with its archive size at run time. */
export type CombineSourceSnapshot = {
  id: string;
  name: string;
  /** Total archived messages in the channel. */
  messages: number;
  /** Messages inside the origin window (the candidate pool). */
  messagesInWindow: number;
};

export type CombineDiagnostics = {
  durationMs: number;
  window: { from: string; to: string } | null;
  originSections: number;
  rangesBuilt: number;
  skippedSections: { sectionId: string; name: string; reason: string }[];
  /** Rows returned by the candidate query. */
  candidatesScanned: number;
  /** Candidates already sitting in an origin section (skipped, not moved). */
  skippedAlreadyInOrigin: number;
  /** Candidates no section range covers (= the action's gapsFound). */
  droppedInGaps: number;
  /** Distinct gap windows that actually contained dropped messages. */
  gapWindowsWithMessages: number;
  assignments: number;
  /** Sum of the updateMany row counts (should equal assignments). */
  updatesApplied: number;
  /** Rollback-map rows written (what undo will walk). */
  auditRows: number;
  error?: string;
};

export type CombineUndoSnapshot = {
  at: string;
  by: string | null;
  restored: number;
  /** Map rows skipped because a later action re-moved the message. */
  skippedChanged: number;
  sectionsRestored: number;
  /** Sections left combined because a newer action still feeds them. */
  sectionsKeptCombined: string[];
  durationMs: number;
};

export type CombineActionDetail = {
  version: number;
  sections: CombineSectionSnapshot[];
  gaps: CombineGapSnapshot[];
  sources: CombineSourceSnapshot[];
  diagnostics: CombineDiagnostics;
  undo?: CombineUndoSnapshot;
};

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asBool(value: unknown, fallback = false): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/** Coerce a `detail` JSON column into the typed shape (never throws). */
export function parseCombineDetail(value: unknown): CombineActionDetail | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const diagRaw = (raw.diagnostics ?? {}) as Record<string, unknown>;
  const windowRaw = diagRaw.window as Record<string, unknown> | null | undefined;

  return {
    version: asNumber(raw.version, COMBINE_DETAIL_VERSION),
    sections: asArray(raw.sections).map((s) => {
      const o = (s ?? {}) as Record<string, unknown>;
      return {
        sectionId: asString(o.sectionId) ?? "",
        name: asString(o.name) ?? "(unknown section)",
        order: asNumber(o.order),
        startTime: asString(o.startTime),
        endTime: asString(o.endTime),
        existingMessages: asNumber(o.existingMessages),
        assigned: asNumber(o.assigned),
        isCombinedBefore: asBool(o.isCombinedBefore),
        isCombinedAfter: asBool(o.isCombinedAfter),
      };
    }),
    gaps: asArray(raw.gaps).map((g) => {
      const o = (g ?? {}) as Record<string, unknown>;
      return {
        previousSectionId: asString(o.previousSectionId) ?? "",
        previousSectionName: asString(o.previousSectionName),
        nextSectionId: asString(o.nextSectionId) ?? "",
        nextSectionName: asString(o.nextSectionName),
        from: asString(o.from) ?? "",
        to: asString(o.to) ?? "",
        messages: asNumber(o.messages),
      };
    }),
    sources: asArray(raw.sources).map((s) => {
      const o = (s ?? {}) as Record<string, unknown>;
      return {
        id: asString(o.id) ?? "",
        name: asString(o.name) ?? "(unknown channel)",
        messages: asNumber(o.messages),
        messagesInWindow: asNumber(o.messagesInWindow),
      };
    }),
    diagnostics: {
      durationMs: asNumber(diagRaw.durationMs),
      window:
        windowRaw && asString(windowRaw.from) && asString(windowRaw.to)
          ? {
              from: asString(windowRaw.from) as string,
              to: asString(windowRaw.to) as string,
            }
          : null,
      originSections: asNumber(diagRaw.originSections),
      rangesBuilt: asNumber(diagRaw.rangesBuilt),
      skippedSections: asArray(diagRaw.skippedSections).map((s) => {
        const o = (s ?? {}) as Record<string, unknown>;
        return {
          sectionId: asString(o.sectionId) ?? "",
          name: asString(o.name) ?? "(unknown section)",
          reason: asString(o.reason) ?? "",
        };
      }),
      candidatesScanned: asNumber(diagRaw.candidatesScanned),
      skippedAlreadyInOrigin: asNumber(diagRaw.skippedAlreadyInOrigin),
      droppedInGaps: asNumber(diagRaw.droppedInGaps),
      gapWindowsWithMessages: asNumber(diagRaw.gapWindowsWithMessages),
      assignments: asNumber(diagRaw.assignments),
      updatesApplied: asNumber(diagRaw.updatesApplied),
      auditRows: asNumber(diagRaw.auditRows),
      error: asString(diagRaw.error) ?? undefined,
    },
    undo: raw.undo
      ? {
          at: asString((raw.undo as Record<string, unknown>).at) ?? "",
          by: asString((raw.undo as Record<string, unknown>).by),
          restored: asNumber((raw.undo as Record<string, unknown>).restored),
          skippedChanged: asNumber(
            (raw.undo as Record<string, unknown>).skippedChanged
          ),
          sectionsRestored: asNumber(
            (raw.undo as Record<string, unknown>).sectionsRestored
          ),
          sectionsKeptCombined: asArray(
            (raw.undo as Record<string, unknown>).sectionsKeptCombined
          ).map((s) => String(s)),
          durationMs: asNumber((raw.undo as Record<string, unknown>).durationMs),
        }
      : undefined,
  };
}

export type CombineLogAction = {
  id: string;
  createdAt: Date;
  actorId?: string | null;
  actorName?: string | null;
  originMode: string;
  originSectionId?: string | null;
  originSectionName?: string | null;
  originChannelId?: string | null;
  originChannelName?: string | null;
  guildName?: string | null;
  sourceChannelNames?: string[];
  assigned: number;
  sectionsTouched: number;
  gapsFound: number;
  detail?: CombineActionDetail | null;
};

/**
 * One-line JSON log for the container logs (docker compose logs web | grep combine).
 * Keeps the same facts as the DB row so a run can be diagnosed from logs alone.
 */
export function formatCombineActionLog(action: CombineLogAction): string {
  const diag = action.detail?.diagnostics;
  return JSON.stringify({
    tag: "combine",
    event: "action",
    id: action.id,
    at: action.createdAt.toISOString(),
    actor: action.actorName ?? action.actorId ?? "unknown",
    guild: action.guildName ?? null,
    origin:
      action.originMode === "channel"
        ? `channel:${action.originChannelName ?? action.originChannelId}`
        : `section:${action.originSectionName ?? action.originSectionId}`,
    sources: action.sourceChannelNames ?? [],
    assigned: action.assigned,
    sectionsTouched: action.sectionsTouched,
    gapsFound: action.gapsFound,
    window: diag?.window ?? null,
    candidatesScanned: diag?.candidatesScanned ?? null,
    skippedAlreadyInOrigin: diag?.skippedAlreadyInOrigin ?? null,
    gapWindowsWithMessages: diag?.gapWindowsWithMessages ?? null,
    durationMs: diag?.durationMs ?? null,
  });
}

/** One-line JSON log for an undo run. */
export function formatCombineUndoLog(input: {
  actionId: string;
  actor: string;
  restored: number;
  skippedChanged: number;
  sectionsRestored: number;
  durationMs: number;
}): string {
  return JSON.stringify({ tag: "combine", event: "undo", ...input });
}
