/**
 * Search-result snippet highlighting (pure). Returns alternating plain/match
 * segments so the caller can render them as React nodes — never as raw HTML.
 */

export type HighlightSegment = { text: string; match: boolean };

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Split `text` into segments, marking occurrences of any of `terms`.
 * Terms shorter than 2 characters are ignored (they would highlight everything).
 */
export function splitHighlight(text: string, terms: string[]): HighlightSegment[] {
  if (!text) return [];
  const clean = [
    ...new Set(terms.map((t) => t.trim()).filter((t) => t.length >= 2)),
  ];
  if (clean.length === 0) return [{ text, match: false }];

  const re = new RegExp(`(${clean.map(escapeRegExp).join("|")})`, "gi");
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
