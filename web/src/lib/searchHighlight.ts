/**
 * Search-result snippet highlighting (pure). Returns alternating plain/match
 * segments so the caller can render them as React nodes — never as raw HTML.
 */

export type HighlightSegment = { text: string; match: boolean };

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Case-insensitive regex matching any of `terms`, or null when nothing usable
 * was passed. Terms shorter than 2 characters are ignored (they would highlight
 * everything).
 */
export function searchTermRegex(terms: string[]): RegExp | null {
  const clean = [
    ...new Set(
      terms
        .map((t) => (typeof t === "string" ? t.trim() : ""))
        .filter((t) => t.length >= 2)
    ),
  ];
  if (clean.length === 0) return null;
  return new RegExp(`(${clean.map(escapeRegExp).join("|")})`, "gi");
}

/** True when `text` contains any of the searched terms. */
export function hasSearchTerm(text: string, terms: string[]): boolean {
  const re = searchTermRegex(terms);
  if (!re || !text) return false;
  re.lastIndex = 0;
  return re.test(text);
}

/**
 * Split `text` into segments, marking occurrences of any of `terms`.
 * Terms shorter than 2 characters are ignored (they would highlight everything).
 */
export function splitHighlight(text: string, terms: string[]): HighlightSegment[] {
  if (!text) return [];
  const re = searchTermRegex(terms);
  if (!re) return [{ text, match: false }];

  const out: HighlightSegment[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    const i = m.index ?? 0;
    if (i > last) out.push({ text: text.slice(last, i), match: false });
    out.push({ text: m[0], match: true });
    last = i + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), match: false });
  return out;
}
