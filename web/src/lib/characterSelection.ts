/**
 * Pure selection helpers for the Separate Character editor tool.
 *
 * A selection is a Set of message ids; the tool never stores ranges while the
 * user works. On save the selection is normalized into `runs` — consecutive
 * selected messages of the target author, in section order — and each run
 * becomes its own character. That way a same-speaker message the user left
 * unselected between two ranges keeps its original speaker.
 */
import { COPY } from "./copy";
import type { MessageDto } from "./messages";

export interface SelectionRun {
  startMessageId: string;
  endMessageId: string;
}

/** Identity fields of a character row, as stored on CharacterSplit. */
export interface CharacterDisplayFields {
  sectionId: string;
  discordUserId: string;
  nickname: string;
  avatarKey: string | null;
  characterPresetId: string | null;
}

/**
 * Ids of the target author's messages between two endpoints (inclusive).
 * Returns an empty set when either endpoint is not in the loaded window.
 */
export function rangeIds(
  messages: MessageDto[],
  startId: string,
  endId: string,
  authorId: string
): Set<string> {
  const startIdx = messages.findIndex((m) => m.id === startId);
  const endIdx = messages.findIndex((m) => m.id === endId);
  if (startIdx < 0 || endIdx < 0) return new Set<string>();
  const lo = Math.min(startIdx, endIdx);
  const hi = Math.max(startIdx, endIdx);
  const next = new Set<string>();
  for (let i = lo; i <= hi; i++) {
    const m = messages[i];
    if (m.authorId === authorId) next.add(m.id);
  }
  return next;
}

/**
 * The selection plus a range. Never replaces, and never clobbers the existing
 * selection when the range cannot be resolved (e.g. an endpoint scrolled out
 * of the loaded window).
 */
export function unionRangeSelection(
  selected: Set<string>,
  messages: MessageDto[],
  startId: string,
  endId: string,
  authorId: string
): Set<string> {
  const range = rangeIds(messages, startId, endId, authorId);
  const next = new Set(selected);
  range.forEach((id) => next.add(id));
  return next;
}

/** Toggle one message in the selection; rejects messages from another author. */
export function toggleSelected(
  selected: Set<string>,
  msg: MessageDto,
  authorId: string,
  onReject: (message: string) => void
): Set<string> {
  if (msg.authorId !== authorId) {
    onReject(COPY.sameUserOnly);
    return selected;
  }
  const next = new Set(selected);
  if (next.has(msg.id)) next.delete(msg.id);
  else next.add(msg.id);
  return next;
}

/**
 * Consecutive selected messages of one author, in section order. Messages from
 * other authors are ignored, so they never break a run; touching runs merge.
 */
export function runsForSelection(
  messages: MessageDto[],
  authorId: string,
  selectedIds: Set<string>
): SelectionRun[] {
  const runs: SelectionRun[] = [];
  let open: SelectionRun | null = null;
  for (const m of messages) {
    if (m.authorId !== authorId) continue;
    if (selectedIds.has(m.id)) {
      if (open) open.endMessageId = m.id;
      else {
        open = { startMessageId: m.id, endMessageId: m.id };
        runs.push(open);
      }
    } else {
      open = null;
    }
  }
  return runs;
}

/**
 * True when two character rows represent the same character. Used to rename or
 * delete every range of a character that was saved as several rows.
 *
 * Note: two characters that were created separately but happen to share the
 * same name and picture are also treated as one — they are visually identical,
 * so the practical effect is "rename/delete both".
 */
export function isSameCharacterDisplay(
  a: CharacterDisplayFields,
  b: CharacterDisplayFields
): boolean {
  return (
    a.sectionId === b.sectionId &&
    a.discordUserId === b.discordUserId &&
    a.nickname === b.nickname &&
    a.avatarKey === b.avatarKey &&
    a.characterPresetId === b.characterPresetId
  );
}
