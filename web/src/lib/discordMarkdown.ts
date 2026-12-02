/**
 * Discord-flavored markdown → safe HTML.
 *
 * Order: protect code → structural (quotes, headings, lists) → inline marks
 * with careful underscore rules.
 * Spacing-only `_` / `_ _` lines render as blank lines (Discord blank-line hack).
 */

import { codeBlockClasses, highlightCode } from "./codeHighlight";

export interface DiscordMarkdownOptions {
  /** Map of custom emoji id → preferred image URL (MinIO or CDN) */
  emojiUrls?: Record<string, string>;
  /** Map of user id → display name for mentions */
  userNames?: Record<string, string>;
  /** Map of role id → display name */
  roleNames?: Record<string, string>;
  /** Map of channel id → display name */
  channelNames?: Record<string, string>;
  /** Show fenced code-block language labels (settings toggle; prior default behavior) */
  showLanguageLabels?: boolean;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function emojiCdnUrl(id: string, animated: boolean): string {
  const ext = animated ? "gif" : "png";
  return `https://cdn.discordapp.com/emojis/${id}.${ext}?size=48&quality=lossless`;
}

function formatDiscordTimestamp(unix: number, style?: string): string {
  const d = new Date(unix * 1000);
  if (Number.isNaN(d.getTime())) return `<t:${unix}${style ? `:${style}` : ""}>`;

  switch (style) {
    case "t":
      return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    case "T":
      return d.toLocaleTimeString(undefined, {
        hour: "numeric",
        minute: "2-digit",
        second: "2-digit",
      });
    case "d":
      return d.toLocaleDateString(undefined, {
        year: "numeric",
        month: "numeric",
        day: "numeric",
      });
    case "D":
      return d.toLocaleDateString(undefined, {
        year: "numeric",
        month: "long",
        day: "numeric",
      });
    case "R": {
      const diff = (d.getTime() - Date.now()) / 1000;
      const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
      const abs = Math.abs(diff);
      if (abs < 60) return rtf.format(Math.round(diff), "second");
      if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
      if (abs < 86400) return rtf.format(Math.round(diff / 3600), "hour");
      if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), "day");
      if (abs < 86400 * 365) return rtf.format(Math.round(diff / (86400 * 30)), "month");
      return rtf.format(Math.round(diff / (86400 * 365)), "year");
    }
    case "F":
      return d.toLocaleString(undefined, {
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
    case "f":
    default:
      return d.toLocaleString(undefined, {
        year: "numeric",
        month: "long",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
  }
}

/** True if this line is only used as visual blank space via underscores. */
function isSpacingUnderscoreLine(line: string): boolean {
  const t = line.trim();
  if (t === "_") return true;
  if (t === "_ _") return true;
  if (t === "__") return true;
  // One or more underscores only (with optional spaces between)
  if (/^(_\s*)+$/.test(t) && !/^__[^_].*__$/.test(t)) {
    // Don't treat a full underline span `__text__` as spacing — those have content.
    // Pure underscore/space lines:
    return /^[_\s]+$/.test(t) && !/__[^_\s]/.test(t);
  }
  return false;
}

/**
 * Apply inline Discord markdown to a single line (or non-code segment).
 * Assumes input is NOT yet HTML-escaped.
 */
function renderInline(text: string, opts: DiscordMarkdownOptions): string {
  // Protect code spans first with placeholders
  const placeholders: string[] = [];
  const protect = (html: string) => {
    const i = placeholders.length;
    placeholders.push(html);
    return `\u0000P${i}\u0000`;
  };

  // Inline code
  let s = text.replace(/`([^`\n]+)`/g, (_, code: string) =>
    protect(`<code>${escapeHtml(code)}</code>`)
  );

  // Custom emoji (before escaping <)
  s = s.replace(/<(a)?:([a-zA-Z0-9_]+):(\d+)>/g, (_, anim, name, id) => {
    const animated = anim === "a";
    const url = opts.emojiUrls?.[id] || emojiCdnUrl(id, animated);
    return protect(
      `<img class="discord-emoji" src="${escapeHtml(url)}" alt=":${escapeHtml(name)}:" title=":${escapeHtml(name)}:" draggable="false" />`
    );
  });

  // Mentions
  s = s.replace(/<@!?(\d+)>/g, (_, id) => {
    const name = opts.userNames?.[id] || `user`;
    return protect(
      `<span class="discord-mention" title="${escapeHtml(id)}">@${escapeHtml(name)}</span>`
    );
  });
  s = s.replace(/<@&(\d+)>/g, (_, id) => {
    const name = opts.roleNames?.[id] || `role`;
    return protect(
      `<span class="discord-mention discord-mention-role" title="${escapeHtml(id)}">@${escapeHtml(name)}</span>`
    );
  });
  s = s.replace(/<#(\d+)>/g, (_, id) => {
    const name = opts.channelNames?.[id] || `channel`;
    return protect(
      `<span class="discord-mention discord-mention-channel" title="${escapeHtml(id)}">#${escapeHtml(name)}</span>`
    );
  });

  // Timestamps
  s = s.replace(/<t:(-?\d+)(?::([tTdDfFR]))?>/g, (_, unix, style) => {
    const label = formatDiscordTimestamp(Number(unix), style);
    const d = new Date(Number(unix) * 1000);
    const title = Number.isNaN(d.getTime()) ? "" : d.toISOString();
    return protect(
      `<span class="discord-timestamp" title="${escapeHtml(title)}">${escapeHtml(label)}</span>`
    );
  });

  // Everyone / here
  s = s.replace(/@(everyone|here)\b/g, (_, w) =>
    protect(`<span class="discord-mention">@${w}</span>`)
  );

  // Angle-bracket links <url> (Discord's "no embed" form). Handled before
  // escaping so the closing > is not swallowed into the URL as "&gt".
  s = s.replace(/<(https?:\/\/[^\s<>]+)>/g, (_, url: string) =>
    protect(
      `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a>`
    )
  );

  // Escape remaining HTML
  s = escapeHtml(s);

  // From here on the text is already HTML-escaped, so link URLs and labels
  // are inserted as-is. Escaping them again turns "&" into "&amp;amp;".

  // Masked links [text](url)
  s = s.replace(
    /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
    (_, label, url) =>
      protect(
        `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`
      )
  );

  // Autolinks
  s = s.replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?'")\]])/g, (url) =>
    protect(
      `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`
    )
  );

  // Spoilers ||text||
  s = s.replace(/\|\|([\s\S]+?)\|\|/g, (_, inner) =>
    protect(`<span class="discord-spoiler" tabindex="0" role="button">${inner}</span>`)
  );

  // Bold **text**
  s = s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");

  // Underline __text__ (must run before italic underscore)
  s = s.replace(/__(.+?)__/g, "<u>$1</u>");

  // Strikethrough ~~text~~
  s = s.replace(/~~(.+?)~~/g, "<s>$1</s>");

  // Italic *text* (single asterisk, not part of **)
  s = s.replace(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/g, "<em>$1</em>");

  // Italic _text_ — careful: require non-space boundaries and avoid spacing underscores
  s = s.replace(/(?<![a-zA-Z0-9_])_([^_\n]+?)_(?![a-zA-Z0-9_])/g, (match, inner: string) => {
    if (!inner.trim() || /^[\s_]+$/.test(inner)) return match;
    return `<em>${inner}</em>`;
  });

  // Restore all placeholders
  s = s.replace(/\u0000P(\d+)\u0000/g, (_, i) => placeholders[Number(i)] ?? "");

  return s;
}

/**
 * Split fenced code blocks out of text.
 *
 * Discord/CommonMark: an optional language id lives on the opening fence line only
 * (after ``` until the newline). It is NOT part of the code body.
 *
 * Rules here:
 * - Multiline: ```lang?\n...body...\n```  (newline required after optional lang)
 * - Single-line: ```...body...``` with no internal newline → entire middle is body
 */
function splitFencedCode(text: string): { type: "code" | "text"; value: string; lang?: string }[] {
  const parts: { type: "code" | "text"; value: string; lang?: string }[] = [];
  const multiRe = /```([a-zA-Z0-9_+-]{0,32})\n([\s\S]*?)```/g;
  const singleRe = /```([^\n`]*?)```/g;

  type Hit = { start: number; end: number; value: string; lang?: string };
  const hits: Hit[] = [];

  let m: RegExpExecArray | null;
  while ((m = multiRe.exec(text)) !== null) {
    hits.push({
      start: m.index,
      end: m.index + m[0].length,
      value: m[2].replace(/\n$/, ""),
      lang: m[1] || undefined,
    });
  }

  while ((m = singleRe.exec(text)) !== null) {
    const start = m.index;
    const end = m.index + m[0].length;
    if (hits.some((h) => start < h.end && end > h.start)) continue;
    hits.push({
      start,
      end,
      value: m[1],
    });
  }

  hits.sort((a, b) => a.start - b.start);

  let last = 0;
  for (const h of hits) {
    if (h.start < last) continue;
    if (h.start > last) {
      parts.push({ type: "text", value: text.slice(last, h.start) });
    }
    parts.push({ type: "code", value: h.value, lang: h.lang });
    last = h.end;
  }
  if (last < text.length) {
    parts.push({ type: "text", value: text.slice(last) });
  }
  if (parts.length === 0) {
    parts.push({ type: "text", value: text });
  }
  return parts;
}

function renderCodeBlock(
  value: string,
  lang?: string,
  showLanguageLabels?: boolean
): string {
  const inner = highlightCode(value, lang);
  const classes = codeBlockClasses(lang);
  const langLabel =
    showLanguageLabels && lang
      ? `<div class="discord-codeblock-lang">${escapeHtml(lang)}</div>`
      : "";
  return `<pre class="discord-codeblock">${langLabel}<code class="${classes}">${inner}</code></pre>`;
}

function renderBlock(text: string, opts: DiscordMarkdownOptions): string {
  const parts = splitFencedCode(text);

  return parts
    .map((p) => {
      if (p.type === "code") {
        return renderCodeBlock(p.value, p.lang, opts.showLanguageLabels);
      }
      return renderTextBlock(p.value, opts);
    })
    .join("");
}

const HEADING_RE = /^(#{1,3})\s+(.+)$/;
const SUBTEXT_RE = /^-#\s+(.*)$/;
const UL_ITEM_RE = /^(\s*)([-*])\s+(.+)$/;
const OL_ITEM_RE = /^(\s*)(\d+)\.\s+(.+)$/;

type ListItem = { indent: number; content: string; ordered: boolean; start?: number };

function parseListItem(line: string): ListItem | null {
  const ul = UL_ITEM_RE.exec(line);
  if (ul) {
    return { indent: ul[1].length, content: ul[3], ordered: false };
  }
  const ol = OL_ITEM_RE.exec(line);
  if (ol) {
    return {
      indent: ol[1].length,
      content: ol[3],
      ordered: true,
      start: Number(ol[2]),
    };
  }
  return null;
}

/** Build nested ul/ol from consecutive list items (indent depth). */
function renderListItems(items: ListItem[], opts: DiscordMarkdownOptions): string {
  if (items.length === 0) return "";

  type Node = { item: ListItem; children: Node[] };
  const roots: Node[] = [];
  const stack: { indent: number; node: Node }[] = [];

  for (const item of items) {
    const node: Node = { item, children: [] };
    while (stack.length && stack[stack.length - 1].indent >= item.indent) {
      stack.pop();
    }
    if (stack.length === 0) {
      roots.push(node);
    } else {
      stack[stack.length - 1].node.children.push(node);
    }
    stack.push({ indent: item.indent, node });
  }

  function renderNodes(nodes: Node[]): string {
    if (nodes.length === 0) return "";
    const ordered = nodes[0].item.ordered;
    const tag = ordered ? "ol" : "ul";
    const startAttr =
      ordered && nodes[0].item.start != null && nodes[0].item.start !== 1
        ? ` start="${nodes[0].item.start}"`
        : "";
    const body = nodes
      .map((n) => {
        const inner = renderInline(n.item.content, opts);
        const nested = renderNodes(n.children);
        return `<li>${inner}${nested}</li>`;
      })
      .join("");
    return `<${tag} class="discord-list"${startAttr}>${body}</${tag}>`;
  }

  return renderNodes(roots);
}

function isBlockHtml(chunk: string): boolean {
  return (
    chunk.startsWith("<blockquote") ||
    chunk.startsWith("<pre") ||
    chunk.startsWith("<h1") ||
    chunk.startsWith("<h2") ||
    chunk.startsWith("<h3") ||
    chunk.startsWith("<ul") ||
    chunk.startsWith("<ol") ||
    chunk.startsWith('<div class="discord-subtext"')
  );
}

function renderTextBlock(text: string, opts: DiscordMarkdownOptions): string {
  const lines = text.split("\n");
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Multi-line quote >>>
    if (line.startsWith(">>> ")) {
      const body = [line.slice(4), ...lines.slice(i + 1)].join("\n");
      out.push(
        `<blockquote class="discord-quote">${renderInline(body, opts).replace(/\n/g, "<br/>")}</blockquote>`
      );
      break;
    }

    // Headings # ## ###
    const heading = HEADING_RE.exec(line);
    if (heading) {
      const level = heading[1].length;
      out.push(
        `<h${level} class="discord-h${level}">${renderInline(heading[2], opts)}</h${level}>`
      );
      i++;
      continue;
    }

    // Subtext -#
    const sub = SUBTEXT_RE.exec(line);
    if (sub) {
      out.push(
        `<div class="discord-subtext">${renderInline(sub[1], opts)}</div>`
      );
      i++;
      continue;
    }

    // Lists (unordered / ordered, including consecutive + nested by indent)
    const firstList = parseListItem(line);
    if (firstList) {
      const items: ListItem[] = [];
      while (i < lines.length) {
        const item = parseListItem(lines[i]);
        if (!item) break;
        items.push(item);
        i++;
      }
      out.push(renderListItems(items, opts));
      continue;
    }

    // Single-line quotes >
    if (line.startsWith("> ") || line === ">") {
      const quoteLines: string[] = [];
      while (i < lines.length && (lines[i].startsWith("> ") || lines[i] === ">")) {
        quoteLines.push(lines[i].startsWith("> ") ? lines[i].slice(2) : "");
        i++;
      }
      out.push(
        `<blockquote class="discord-quote">${quoteLines
          .map((l) =>
            isSpacingUnderscoreLine(l)
              ? `<span class="discord-blank-line" aria-hidden="true">\u00a0</span>`
              : renderInline(l, opts)
          )
          .join("<br/>")}</blockquote>`
      );
      continue;
    }

    // Spacing underscore lines (`_`, `_ _`, etc.) → empty line like Discord
    if (isSpacingUnderscoreLine(line)) {
      out.push(`<span class="discord-blank-line" aria-hidden="true">\u00a0</span>`);
    } else {
      out.push(renderInline(line, opts));
    }
    i++;
  }

  // Join lines with <br/>, but block-level elements stay intact
  const result: string[] = [];
  let run: string[] = [];
  const flush = () => {
    if (run.length) {
      result.push(run.join("<br/>"));
      run = [];
    }
  };
  for (const chunk of out) {
    if (isBlockHtml(chunk)) {
      flush();
      result.push(chunk);
    } else {
      run.push(chunk);
    }
  }
  flush();
  return result.join("");
}

/**
 * Convert Discord message content to safe HTML string.
 */
export function discordMarkdownToHtml(
  content: string,
  opts: DiscordMarkdownOptions = {}
): string {
  if (!content) return "";
  return renderBlock(content, opts);
}

/**
 * Collect custom emoji ids referenced in content.
 */
export function collectEmojiIds(content: string): string[] {
  const ids: string[] = [];
  const re = /<a?:[a-zA-Z0-9_]+:(\d+)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    ids.push(m[1]);
  }
  return ids;
}
