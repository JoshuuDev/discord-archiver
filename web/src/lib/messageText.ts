/**
 * Plain-text rendering of Discord markdown, for compact previews (reply bars,
 * tooltips). Message bodies render real markdown through
 * `discordMarkdownToHtml` — never through this.
 */

export function stripMdLite(
  s: string,
  mentionNames?: {
    users?: Record<string, string>;
    channels?: Record<string, string>;
    roles?: Record<string, string>;
  }
): string {
  return s
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/\*(.+?)\*/g, "$1")
    .replace(/_([^_]+)_/g, "$1")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/\|\|(.+?)\|\|/g, "$1")
    .replace(/<a?:([a-zA-Z0-9_]+):\d+>/g, ":$1:")
    .replace(/<@!?(\d+)>/g, (_, id: string) => `@${mentionNames?.users?.[id] || "user"}`)
    .replace(/<@&(\d+)>/g, (_, id: string) => `@${mentionNames?.roles?.[id] || "role"}`)
    .replace(/<#(\d+)>/g, (_, id: string) => `#${mentionNames?.channels?.[id] || "channel"}`)
    .replace(/\n+/g, " ")
    .trim();
}
