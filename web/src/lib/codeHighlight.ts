/**
 * Syntax highlighting for Discord fenced code blocks via highlight.js.
 */

import hljs from "highlight.js";
import { ansiToHtml } from "./ansiHighlight";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const NO_HIGHLIGHT = new Set([
  "",
  "plaintext",
  "text",
  "txt",
  "plain",
  "none",
]);

/** Normalize fence language token. */
export function normalizeLang(lang?: string | null): string {
  return (lang || "").trim().toLowerCase();
}

/**
 * Render fenced code body to safe HTML (spans for tokens / ANSI).
 * Does not wrap in &lt;pre&gt;/&lt;code&gt;.
 */
export function highlightCode(code: string, lang?: string | null): string {
  const normalized = normalizeLang(lang);

  if (normalized === "ansi") {
    return ansiToHtml(code);
  }

  if (NO_HIGHLIGHT.has(normalized)) {
    return escapeHtml(code);
  }

  if (!normalized || !hljs.getLanguage(normalized)) {
    return escapeHtml(code);
  }

  try {
    return hljs.highlight(code, {
      language: normalized,
      ignoreIllegals: true,
    }).value;
  } catch {
    return escapeHtml(code);
  }
}

/** CSS class list for the &lt;code&gt; element. */
export function codeBlockClasses(lang?: string | null): string {
  const normalized = normalizeLang(lang);
  if (!normalized || NO_HIGHLIGHT.has(normalized)) {
    return "hljs";
  }
  if (normalized === "ansi") {
    return "hljs language-ansi";
  }
  if (hljs.getLanguage(normalized)) {
    return `hljs language-${normalized}`;
  }
  return "hljs";
}
