/**
 * Discord-style ANSI code block renderer.
 * Supports format (0/1/4), FG 30–37, BG 40–47 used by Discord clients.
 */

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

interface AnsiStyle {
  bold: boolean;
  underline: boolean;
  fg: number | null;
  bg: number | null;
}

function emptyStyle(): AnsiStyle {
  return { bold: false, underline: false, fg: null, bg: null };
}

function applyCodes(style: AnsiStyle, codes: number[]): AnsiStyle {
  let next = { ...style };
  for (const code of codes) {
    if (code === 0) {
      next = emptyStyle();
    } else if (code === 1) {
      next.bold = true;
    } else if (code === 4) {
      next.underline = true;
    } else if (code === 22) {
      next.bold = false;
    } else if (code === 24) {
      next.underline = false;
    } else if (code === 39) {
      next.fg = null;
    } else if (code === 49) {
      next.bg = null;
    } else if (code >= 30 && code <= 37) {
      next.fg = code;
    } else if (code >= 40 && code <= 47) {
      next.bg = code;
    } else if (code >= 90 && code <= 97) {
      // Bright FG — map to base FG classes (Discord mainly uses 30–37)
      next.fg = code - 60;
    } else if (code >= 100 && code <= 107) {
      next.bg = code - 60;
    }
    // Unknown codes ignored
  }
  return next;
}

function styleClasses(style: AnsiStyle): string {
  const classes: string[] = [];
  if (style.bold) classes.push("ansi-bold");
  if (style.underline) classes.push("ansi-underline");
  if (style.fg != null) classes.push(`ansi-fg-${style.fg}`);
  if (style.bg != null) classes.push(`ansi-bg-${style.bg}`);
  return classes.join(" ");
}

function wrapText(text: string, style: AnsiStyle): string {
  if (!text) return "";
  const escaped = escapeHtml(text);
  const cls = styleClasses(style);
  if (!cls) return escaped;
  return `<span class="${cls}">${escaped}</span>`;
}

/**
 * Convert ANSI-escaped plain text to HTML spans. Input must be raw code body
 * (not pre-escaped). Escape sequences are consumed, never shown as text.
 */
export function ansiToHtml(input: string): string {
  // ESC [ ... m  — also accept the literal ESC character and \u001b forms already decoded
  const re = /\u001b\[([\d;]*)m|\u009b([\d;]*)m/g;
  let style = emptyStyle();
  let last = 0;
  let out = "";
  let m: RegExpExecArray | null;

  while ((m = re.exec(input)) !== null) {
    if (m.index > last) {
      out += wrapText(input.slice(last, m.index), style);
    }
    const paramStr = m[1] ?? m[2] ?? "";
    const codes =
      paramStr === ""
        ? [0]
        : paramStr.split(";").map((p) => {
            const n = Number(p);
            return Number.isFinite(n) ? n : 0;
          });
    style = applyCodes(style, codes);
    last = m.index + m[0].length;
  }

  if (last < input.length) {
    out += wrapText(input.slice(last), style);
  }

  return out;
}
