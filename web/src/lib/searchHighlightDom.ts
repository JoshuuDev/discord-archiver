"use client";

/**
 * Mark matched search terms inside already-rendered message HTML.
 *
 * The markdown source cannot be marked up directly (inserting tags into
 * `**bold**` or a code fence changes what it renders as), so the mark goes on
 * afterwards, by walking text nodes of the rendered container. Code blocks and
 * inline code are skipped: a mark there would be invisible inside the code
 * styling and can break the copy affordance.
 */
import { searchTermRegex } from "./searchHighlight";

const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "CODE", "PRE", "MARK", "TEXTAREA"]);

/** Undo a previous pass, so re-running stays idempotent. */
function clearMarks(root: HTMLElement): void {
  for (const mark of Array.from(root.querySelectorAll("mark.search-hit"))) {
    const parent = mark.parentNode;
    if (!parent) continue;
    parent.replaceChild(document.createTextNode(mark.textContent ?? ""), mark);
    parent.normalize();
  }
}

/**
 * Wrap every occurrence of `terms` in `<mark class="search-hit">` inside `root`.
 * Safe to call repeatedly (it clears its own marks first).
 */
export function markSearchHits(root: HTMLElement, terms: string[]): void {
  clearMarks(root);

  const re = searchTermRegex(terms);
  if (!re) return;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (SKIP_TAGS.has(parent.tagName)) return NodeFilter.FILTER_REJECT;
      const text = node.nodeValue ?? "";
      if (!text.trim()) return NodeFilter.FILTER_REJECT;
      re.lastIndex = 0;
      return re.test(text) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });

  const hits: Text[] = [];
  while (walker.nextNode()) hits.push(walker.currentNode as Text);

  for (const node of hits) {
    const text = node.nodeValue ?? "";
    const frag = document.createDocumentFragment();
    let last = 0;
    re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      if (match[0].length === 0) {
        re.lastIndex += 1;
        continue;
      }
      if (match.index > last) {
        frag.appendChild(document.createTextNode(text.slice(last, match.index)));
      }
      const mark = document.createElement("mark");
      mark.className = "search-hit";
      mark.textContent = match[0];
      frag.appendChild(mark);
      last = match.index + match[0].length;
    }
    if (last === 0) continue;
    if (last < text.length) {
      frag.appendChild(document.createTextNode(text.slice(last)));
    }
    node.parentNode?.replaceChild(frag, node);
  }
}
