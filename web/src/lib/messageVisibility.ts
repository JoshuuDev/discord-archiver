/**
 * Who may see which messages.
 *
 * Hidden messages (an admin overlay flag) must never reach a non-admin, and
 * this is the only place that decides it. It used to be decided twice: the
 * messages API filtered on the override relation, while the reader page (and
 * the editor's copy of it) loaded every hidden message id into a `notIn` list
 * capped at 20 000 — the same rule, expressed two ways, which is how they
 * drift, and a cap that would start leaking hidden messages once the archive
 * passed it.
 */
import type { Prisma } from "@prisma/client";
import { canAccessAdmin, type SessionRole } from "@/lib/roles";

export function visibleMessageWhere(
  role: SessionRole | undefined
): Prisma.MessageWhereInput {
  if (canAccessAdmin(role ?? null)) return {};

  // `AND` rather than a top-level `OR`: callers add their own `OR` for paging
  // windows, and spreading this must not let theirs replace the guard.
  return {
    AND: [
      {
        OR: [
          { contentOverride: { is: null } },
          { contentOverride: { is: { hidden: false } } },
          // A hidden row that was deleted from the overlay is visible again.
          { contentOverride: { is: { deletedAt: { not: null } } } },
        ],
      },
    ],
  };
}
