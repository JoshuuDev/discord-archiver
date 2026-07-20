/**
 * Table-of-contents parser for the admin TOC → Sections tool.
 *
 * Design notes for future features (not implemented here):
 * - `name` is free-form display metadata (future: edit titles in place).
 * - `order` is independent display rank (future: reorder without reassigning messages).
 * - Do not re-derive `order` from Discord snowflakes; chronology lives only in
 *   message range assignment via `startMessageId` / timestamps.
 */

export interface ParsedSection {
  name: string;
  messageId: string | null;
  channelId: string | null;
  guildId: string | null;
  rawLink: string | null;
  /** Display order from parse sequence (0-based). Mutable metadata for future reorder. */
  order: number;
  warning?: string;
}

const LINK_REGEX =
  /https:\/\/(?:ptb\.|canary\.)?discord\.com\/channels\/(\d+)\/(\d+)\/(\d+)/i;

/**
 * Discord paste often injects invisible format characters before message links
 * (especially U+2060 WORD JOINER). They are not whitespace, so String#trim
 * leaves them — and they used to be misread as a same-line title, wiping the
 * real Session N heading stored in pendingTitle.
 */
const INVISIBLE_CHARS =
  /[\u200B-\u200D\u2060\uFEFF\u00AD\u180E\u2028\u2029]/g;

function normalizeLine(line: string): string {
  return line.replace(INVISIBLE_CHARS, "").trim();
}

/**
 * Known heading patterns for title-only lines (no URL on the same line).
 * Full match is the section name, including optional parenthetical subtitle.
 */
const TITLE_PATTERNS: RegExp[] = [
  // Private Session 1 (…), Session 118.5, Chapter 3, Part 2 (Finale)
  /^(?:Private\s+)?(?:Session|Chapter|Part)\s+\d+(?:\.\d+)?(?:\s*\([^)]*\))?/i,
  // INTERMISSION #1, Intermission 2 (Break)
  /^Intermission\s*#?\s*\d+(?:\.\d+)?(?:\s*\([^)]*\))?/i,
];

function matchKnownTitle(line: string): string | null {
  for (const re of TITLE_PATTERNS) {
    const m = line.match(re);
    if (m) return m[0].trim();
  }
  return null;
}

/** Text before a Discord message URL, with trailing separators stripped. */
function titleBeforeLink(line: string, linkIndex: number): string | null {
  const before = normalizeLine(
    line.slice(0, linkIndex).replace(/[:\-–—\s]+$/u, "")
  );
  return before.length > 0 ? before : null;
}

function missingLinkSection(name: string, order: number): ParsedSection {
  return {
    name,
    guildId: null,
    channelId: null,
    messageId: null,
    rawLink: null,
    order,
    warning: "No Discord message link provided",
  };
}

/**
 * Parse pasted TOC text into sections in document order.
 * Supports title+link on one line, title then link on the next line, and
 * expanded headings (Private Session, decimals, INTERMISSION, full subtitles).
 */
export function parseToc(text: string): ParsedSection[] {
  const lines = text
    .split(/\r?\n/)
    .map(normalizeLine)
    .filter(Boolean);

  const sections: ParsedSection[] = [];
  let pendingTitle: string | null = null;

  const nextOrder = () => sections.length;

  const flushPending = () => {
    if (pendingTitle) {
      sections.push(missingLinkSection(pendingTitle, nextOrder()));
      pendingTitle = null;
    }
  };

  for (const line of lines) {
    const linkMatch = line.match(LINK_REGEX);

    if (linkMatch && linkMatch.index !== undefined) {
      const sameLineTitle = titleBeforeLink(line, linkMatch.index);
      const name =
        sameLineTitle ??
        pendingTitle ??
        `Untitled (${linkMatch[3].slice(-6)})`;
      const warning =
        !sameLineTitle && !pendingTitle
          ? "No title found before this link"
          : undefined;

      sections.push({
        name,
        guildId: linkMatch[1],
        channelId: linkMatch[2],
        messageId: linkMatch[3],
        rawLink: linkMatch[0],
        order: nextOrder(),
        warning,
      });
      pendingTitle = null;
      continue;
    }

    const known = matchKnownTitle(line);
    if (known) {
      // New title while one is pending → previous had no link
      flushPending();
      pendingTitle = known;
      continue;
    }

    // Unrecognized non-link line: ignore (avoid treating prose as sections)
  }

  flushPending();

  // Re-assign order densely in case anything was inserted mid-stream
  return sections.map((s, i) => ({ ...s, order: i }));
}

/**
 * Discord snowflakes are time-ordered. Lexicographic compare works when lengths match.
 * Used only for message range assignment — never for display `order`.
 */
export function snowflakeCompare(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length;
  return a < b ? -1 : a > b ? 1 : 0;
}
