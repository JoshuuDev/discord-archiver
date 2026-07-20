/**
 * Discord-flavored markdown → safe HTML.
 *
 * Order: protect code → structural (quotes) → inline marks with careful underscore rules.
 * Spacing-only `_` / `_ _` lines render as blank lines (Discord blank-line hack).
 */

export interface DiscordMarkdownOptions {
  /** Map of custom emoji id → preferred image URL (MinIO or CDN) */
  emojiUrls?: Record<string, string>;
  /** Map of user id → display name for mentions */
  userNames?: Record<string, string>;
  /** Map of role id → display name */
  roleNames?: Record<string, string>;
  /** Map of channel id → display name */
  channelNames?: Record<string, string>;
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
    return protect(
      `<span class="discord-timestamp" title="${escapeHtml(new Date(Number(unix) * 1000).toISOString())}">${escapeHtml(label)}</span>`
    );
  });

  // Everyone / here
  s = s.replace(/@(everyone|here)\b/g, (_, w) =>
    protect(`<span class="discord-mention">@${w}</span>`)
  );

  // Escape remaining HTML
  s = escapeHtml(s);

  // Restore protected tokens temporarily as unique markers that won't be mangled
  // (placeholders may contain HTML; put them back after marks)

  // Masked links [text](url) — text already escaped
  s = s.replace(
    /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
    (_, label, url) =>
      protect(
        `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`
      )
  );

  // Autolinks
  s = s.replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?'")\]])/g, (url) =>
    protect(
      `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a>`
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
  // Match _word_ or _phrase with spaces_ but not lone _ or _ _
  s = s.replace(/(?<![a-zA-Z0-9_])_([^_\n]+?)_(?![a-zA-Z0-9_])/g, (match, inner: string) => {
    // Reject pure whitespace / underscore-ish spacing content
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
 * Bug we hit: optional `\n?` after the lang capture let the first word of the body
 * (e.g. "Connection") be eaten as a fake language when the fence was written as
 * ```Connection or ```Connection``` — then we never rendered the lang label, so the
 * word vanished.
 *
 * Rules here:
 * - Multiline: ```lang?\n...body...\n```  (newline required after optional lang)
 * - Single-line: ```...body...``` with no internal newline → entire middle is body
 */
function splitFencedCode(text: string): { type: "code" | "text"; value: string; lang?: string }[] {
  const parts: { type: "code" | "text"; value: string; lang?: string }[] = [];
  // Multiline fences first (lang only if on the same line as ``` and before \n)
  // Lang: short token only (letters/digits/_+/-), not prose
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
    // Skip if already covered by a multiline match
    if (hits.some((h) => start < h.end && end > h.start)) continue;
    hits.push({
      start,
      end,
      // Single-line: do NOT treat leading word as language — it's the code
      value: m[1],
    });
  }

  hits.sort((a, b) => a.start - b.start);

  let last = 0;
  for (const h of hits) {
    if (h.start < last) continue; // overlap safety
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

function renderBlock(text: string, opts: DiscordMarkdownOptions): string {
  const parts = splitFencedCode(text);

  return parts
    .map((p) => {
      if (p.type === "code") {
        // Show fence language when present (Discord puts it on the opening ``` line;
        // it is not in the body, but clients often surface it — we were dropping it).
        const langLabel = p.lang
          ? `<div class="discord-codeblock-lang">${escapeHtml(p.lang)}</div>`
          : "";
        return `<pre class="discord-codeblock">${langLabel}<code>${escapeHtml(p.value)}</code></pre>`;
      }
      return renderTextBlock(p.value, opts);
    })
    .join("");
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
    // (underscores are markdown hacks and should not be visible)
    if (isSpacingUnderscoreLine(line)) {
      out.push(`<span class="discord-blank-line" aria-hidden="true">\u00a0</span>`);
    } else {
      out.push(renderInline(line, opts));
    }
    i++;
  }

  // Join lines with <br/>, but blockquotes/pre are already block-level
  // Rebuild carefully: consecutive non-block strings join with br
  const result: string[] = [];
  let run: string[] = [];
  const flush = () => {
    if (run.length) {
      result.push(run.join("<br/>"));
      run = [];
    }
  };
  for (const chunk of out) {
    if (chunk.startsWith("<blockquote") || chunk.startsWith("<pre")) {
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
