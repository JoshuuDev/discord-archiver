/**
 * The reader renders every loaded message with one markdown options object, but
 * the server sends a mention-name and emoji map per page: each batch only knows
 * the people, channels, roles and emoji that its own messages use. Scrolling
 * loads more batches into the same list, so the lookups must be the union of
 * every loaded message's maps, not the first message's.
 */

export type MarkdownLookups = {
  emojiUrls: Record<string, string>;
  userNames: Record<string, string>;
  roleNames: Record<string, string>;
  channelNames: Record<string, string>;
};

type LookupSource = {
  emojiUrls?: Record<string, string> | null;
  mentionNames?: {
    users?: Record<string, string> | null;
    roles?: Record<string, string> | null;
    channels?: Record<string, string> | null;
  } | null;
};

/**
 * Merge the lookups of all loaded messages. Messages that share one map object
 * (a page mapped on the server and not re-serialized) are only read once.
 * Every message in the reader comes from the same session, so the same id never
 * resolves to two different names; when it does (a refresh after an edit), the
 * later message in the list wins.
 */
export function mergeMarkdownLookups(messages: readonly LookupSource[]): MarkdownLookups {
  const out: MarkdownLookups = { emojiUrls: {}, userNames: {}, roleNames: {}, channelNames: {} };
  const seen = new Set<object>();
  const add = (target: Record<string, string>, source?: Record<string, string> | null) => {
    if (!source || seen.has(source)) return;
    seen.add(source);
    Object.assign(target, source);
  };
  for (const m of messages) {
    add(out.emojiUrls, m.emojiUrls);
    add(out.userNames, m.mentionNames?.users);
    add(out.roleNames, m.mentionNames?.roles);
    add(out.channelNames, m.mentionNames?.channels);
  }
  return out;
}
