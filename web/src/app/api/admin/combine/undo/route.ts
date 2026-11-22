import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { requireCapability } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  COMBINE_DETAIL_VERSION,
  formatCombineUndoLog,
  parseCombineDetail,
  type CombineUndoSnapshot,
} from "@/lib/combineLog";

/** Rows per statement — keeps well under Postgres' 65535 bind-parameter cap. */
const CHUNK = 500;

function jsonInput(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

/**
 * Undo one combine run.
 *
 * Walks the run's rollback map (CombineActionMessage) and puts every message
 * back into the section it had before the run. Messages that a LATER action has
 * since moved somewhere else are left alone (`skippedChanged`) so undoing an old
 * run can never clobber newer work. `isCombined` is restored to its previous
 * value unless a newer, not-yet-undone action still feeds that section.
 *
 * Body: { actionId: string }
 */
export async function POST(req: NextRequest) {
  const session = await requireCapability("combine");
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const startedAt = Date.now();
  const body = await req.json().catch(() => null);
  const actionId = (body as { actionId?: unknown } | null)?.actionId;
  if (typeof actionId !== "string" || actionId.length === 0) {
    return NextResponse.json({ error: "actionId required" }, { status: 400 });
  }

  const action = await prisma.combineAction.findUnique({
    where: { id: actionId },
    select: {
      id: true,
      createdAt: true,
      undoneAt: true,
      undoneBy: true,
      originMode: true,
      originSectionName: true,
      originChannelName: true,
      assigned: true,
      detail: true,
    },
  });
  if (!action) {
    return NextResponse.json(
      { error: "Combine action not found" },
      { status: 404 }
    );
  }
  if (action.undoneAt) {
    return NextResponse.json(
      {
        error: `Already undone at ${action.undoneAt.toISOString()}${
          action.undoneBy ? ` by ${action.undoneBy}` : ""
        }`,
      },
      { status: 400 }
    );
  }

  const mapRows = await prisma.combineActionMessage.findMany({
    where: { actionId },
    select: { messageId: true, previousSectionId: true, targetSectionId: true },
  });

  if (mapRows.length === 0) {
    return NextResponse.json(
      {
        error:
          action.assigned > 0
            ? "This run has no rollback map (it failed while writing) — nothing to undo."
            : "This run moved no messages — nothing to undo.",
      },
      { status: 400 }
    );
  }

  // Group by (target → previous) so each updateMany is a single section move.
  const groups = new Map<string, { target: string; previous: string | null; ids: string[] }>();
  for (const row of mapRows) {
    const key = `${row.targetSectionId}|${row.previousSectionId ?? ""}`;
    const g = groups.get(key) ?? {
      target: row.targetSectionId,
      previous: row.previousSectionId,
      ids: [],
    };
    g.ids.push(row.messageId);
    groups.set(key, g);
  }

  let restored = 0;
  try {
    const ops: Prisma.PrismaPromise<unknown>[] = [];
    for (const g of groups.values()) {
      for (let i = 0; i < g.ids.length; i += CHUNK) {
        ops.push(
          prisma.message.updateMany({
            // Only rows still sitting in the section this run put them in.
            where: { id: { in: g.ids.slice(i, i + CHUNK) }, sectionId: g.target },
            data: { sectionId: g.previous },
          })
        );
      }
    }
    const results = await prisma.$transaction(ops);
    for (const r of results) {
      if (r && typeof r === "object" && "count" in r) {
        restored += Number((r as { count: number }).count);
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(
      JSON.stringify({
        tag: "combine",
        event: "undo_failed",
        id: action.id,
        actor: session.name ?? session.discordId,
        error: message,
      })
    );
    return NextResponse.json(
      { error: `Undo failed, nothing changed: ${message}` },
      { status: 500 }
    );
  }

  // Restore isCombined for sections this run flipped on, unless a newer
  // (not-yet-undone) action still feeds them.
  const detail = parseCombineDetail(action.detail);
  const flipped = (detail?.sections ?? []).filter(
    (s) => s.isCombinedAfter && !s.isCombinedBefore
  );
  const claimedByNewer =
    flipped.length > 0
      ? await prisma.combineActionMessage.findMany({
          where: {
            targetSectionId: { in: flipped.map((s) => s.sectionId) },
            actionId: { not: action.id },
            action: { undoneAt: null, createdAt: { gt: action.createdAt } },
          },
          select: { targetSectionId: true },
          distinct: ["targetSectionId"],
        })
      : [];
  const claimedIds = new Set(claimedByNewer.map((r) => r.targetSectionId));
  const restoreIds = flipped
    .map((s) => s.sectionId)
    .filter((id) => !claimedIds.has(id));

  if (restoreIds.length > 0) {
    await prisma.section.updateMany({
      where: { id: { in: restoreIds } },
      data: { isCombined: false },
    });
  }

  const snapshot: CombineUndoSnapshot = {
    at: new Date().toISOString(),
    by: session.name ?? session.discordId,
    restored,
    skippedChanged: mapRows.length - restored,
    sectionsRestored: restoreIds.length,
    sectionsKeptCombined: [...claimedIds],
    durationMs: Date.now() - startedAt,
  };

  const nextDetail = detail
    ? { ...detail, undo: snapshot }
    : {
        version: COMBINE_DETAIL_VERSION,
        sections: [],
        gaps: [],
        sources: [],
        undo: snapshot,
      };

  await prisma.combineAction.update({
    where: { id: action.id },
    data: {
      undoneAt: new Date(snapshot.at),
      undoneBy: snapshot.by,
      detail: jsonInput(nextDetail),
    },
  });

  console.log(
    formatCombineUndoLog({
      actionId: action.id,
      actor: snapshot.by ?? "unknown",
      restored,
      skippedChanged: snapshot.skippedChanged,
      sectionsRestored: snapshot.sectionsRestored,
      durationMs: snapshot.durationMs,
    })
  );

  return NextResponse.json({
    ok: true,
    actionId: action.id,
    restored,
    skippedChanged: snapshot.skippedChanged,
    sectionsRestored: snapshot.sectionsRestored,
    sectionsKeptCombined: snapshot.sectionsKeptCombined,
    durationMs: snapshot.durationMs,
    message:
      `Undid combine: restored ${restored} message(s)` +
      (snapshot.skippedChanged > 0
        ? `, left ${snapshot.skippedChanged} alone (moved by a later action)`
        : "") +
      `; ${snapshot.sectionsRestored} section(s) un-flagged as combined.`,
  });
}
