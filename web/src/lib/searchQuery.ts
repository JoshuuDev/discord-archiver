/**
 * Discord-style archive search query parsing and pure filter/sort helpers.
 *
 * Filters supported (Discord Help parity subset + extras):
 *   free text keywords (message text + attachment filenames)
 *   from:<user>  mentions:<user>  has:<type>  before:/after:/during:<date>  in:<channel>
 *   Extra: has:file/image/video/sound; character:<preset>, user id filters.
 *
 * Names in from:/mentions:/character: are resolved to ids by the API before
 * filtering (see searchIdentity.ts); this module only sees resolved ids plus
 * the raw tokens for error reporting.
 */

export type HasFilter =
  | "link"
  | "embed"
  | "file"
  | "image"
  | "video"
  | "sound"
  | "sticker"
  | "poll";

/**
 * Result ordering. `newest`/`oldest` walk the archive's (createdAt, id) order;
 * `reactions` is a beauty contest on the reaction snapshot count.
 */
export type SearchSort = "newest" | "oldest" | "reactions";

export type ParsedSearchQuery = {
  /** Unquoted free-text tokens (AND) */
  keywords: string[];
  /** from: tokens (username, display name, or snowflake) */
  from: string[];
  /** mentions: tokens */
  mentions: string[];
  /** has: types */
  has: HasFilter[];
  /** before: end of day exclusive upper bound */
  before: Date | null;
  /** after: start of day inclusive lower bound */
  after: Date | null;
  /** during: calendar day (local) */
  during: Date | null;
  /** in: channel name or id */
  in: string[];
  /** character: preset name/id filter */
  character: string[];
  /** sort: result ordering (default newest) */
  sort: SearchSort;
  /** Raw remaining for display */
  raw: string;
};

/** Accepted spellings of each sort, so `sort:new` works like the button. */
const SORT_VALUES: Record<string, SearchSort> = {
  newest: "newest",
  new: "newest",
  oldest: "oldest",
  old: "oldest",
  reactions: "reactions",
  reaction: "reactions",
  top: "reactions",
};

const HAS_VALUES = new Set<string>([
  "link",
  "embed",
  "file",
  "image",
  "video",
  "sound",
  "sticker",
  "poll",
]);

const TOKEN_RE =
  /(?:([a-zA-Z]+):(?:"([^"]*)"|(\S+)))|(?:"([^"]+)")|(\S+)/g;

function parseDateToken(raw: string): Date | null {
  const s = raw.trim();
  if (!s) return null;
  // YYYY-MM-DD or YYYY/MM/DD
  const m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]) - 1;
    const d = Number(m[3]);
    const dt = new Date(y, mo, d);
    if (
      dt.getFullYear() === y &&
      dt.getMonth() === mo &&
      dt.getDate() === d
    ) {
      return dt;
    }
    return null;
  }
  const t = Date.parse(s);
  if (Number.isNaN(t)) return null;
  return new Date(t);
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function endOfDay(d: Date): Date {
  return new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate(),
    23,
    59,
    59,
    999
  );
}

/** Parse a Discord-style search string into structured filters. */
export function parseSearchQuery(input: string): ParsedSearchQuery {
  const raw = input ?? "";
  const result: ParsedSearchQuery = {
    keywords: [],
    from: [],
    mentions: [],
    has: [],
    before: null,
    after: null,
    during: null,
    in: [],
    character: [],
    sort: "newest",
    raw,
  };

  const text = raw.trim();
  if (!text) return result;

  TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TOKEN_RE.exec(text)) !== null) {
    const key = m[1]?.toLowerCase();
    const filterVal = m[2] ?? m[3];
    const quoted = m[4];
    const bare = m[5];

    if (key && filterVal !== undefined) {
      const val = filterVal.trim();
      if (!val) continue;
      switch (key) {
        case "from":
          result.from.push(val);
          break;
        case "mentions":
        case "mention":
          result.mentions.push(val);
          break;
        case "has": {
          const h = val.toLowerCase();
          if (HAS_VALUES.has(h)) {
            // SAFETY: HAS_VALUES membership was just verified, so `h` is a
            // valid HasFilter literal.
            result.has.push(h as HasFilter);
          }
          break;
        }
        case "before": {
          const d = parseDateToken(val);
          if (d) result.before = startOfDay(d);
          break;
        }
        case "after": {
          const d = parseDateToken(val);
          if (d) result.after = endOfDay(d);
          break;
        }
        case "during": {
          const d = parseDateToken(val);
          if (d) result.during = startOfDay(d);
          break;
        }
        case "in":
          result.in.push(val.replace(/^#/, ""));
          break;
        case "character":
        case "preset":
          result.character.push(val);
          break;
        case "sort":
        case "sortby": {
          const s = SORT_VALUES[val.toLowerCase()];
          // An unknown sort value stays free text rather than silently appearing
          // to work — the same rule as any other unrecognised filter.
          if (s) result.sort = s;
          else result.keywords.push(`${key}:${val}`);
          break;
        }
        default:
          // Unknown filter key treated as keyword "key:val"
          result.keywords.push(`${key}:${val}`);
          break;
      }
      continue;
    }

    if (quoted) {
      result.keywords.push(quoted.trim());
      continue;
    }
    if (bare) {
      result.keywords.push(bare);
    }
  }

  return result;
}

/** Lightweight message shape for pure filtering (tests + client-side preview). */
export type SearchableMessage = {
  id: string;
  content: string;
  createdAt: Date | string;
  authorId: string;
  authorUsername: string;
  authorDisplayName?: string | null;
  authorName?: string; // effective display
  channelId: string;
  channelName?: string | null;
  hasAttachments?: boolean;
  hasEmbeds?: boolean;
  hasLink?: boolean;
  hasImage?: boolean;
  hasVideo?: boolean;
  hasSound?: boolean;
  hasFile?: boolean;
  hasSticker?: boolean;
  hasPoll?: boolean;
  attachmentFilenames?: string[];
  mentionUserIds?: string[];
  /** Reaction snapshot count on this message (MessageReaction rows). */
  reactionCount?: number;
  /** Character preset id/name applied to this message (overlay) */
  characterPresetId?: string | null;
  characterPresetName?: string | null;
};

function norm(s: string): string {
  return s.trim().toLowerCase();
}

/** Normalize a name token: trim, lowercase, '_' → space, collapse whitespace. */
export function normalizeNameToken(token: string): string {
  return token.trim().toLowerCase().replace(/_/g, " ").replace(/\s+/g, " ");
}

/**
 * Case-insensitive substring match of a name token against a name, with '_'
 * treated as a space so `from:Alice_Angel` finds the display name "Alice Angel".
 */
export function nameTokenMatches(
  token: string,
  name: string | null | undefined
): boolean {
  if (!name) return false;
  const t = normalizeNameToken(token);
  if (!t) return false;
  return normalizeNameToken(name).includes(t);
}

/** The DB-side search variants of a token: spaced form plus underscore form. */
export function tokenVariants(token: string): string[] {
  const t = normalizeNameToken(token);
  const underscore = t.replace(/ /g, "_");
  return underscore === t ? [t] : [t, underscore];
}

/** True when the query text itself carries a sort: token. */
export function hasSortToken(text: string): boolean {
  return /(^|\s)(sort|sortby):/i.test(text);
}

/** Parse a `sort=` request param. Unknown or missing → null (caller decides). */
export function sortFromParam(raw: string | null | undefined): SearchSort | null {
  if (!raw) return null;
  return SORT_VALUES[raw.trim().toLowerCase()] ?? null;
}

/**
 * Remove any sort: token from the query text, so the sort dropdown and the box
 * can never disagree about the ordering.
 */
export function stripSortToken(text: string): string {
  return text
    .replace(/(^|\s)(sort|sortby):(?:"[^"]*"|\S+)/gi, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function matchesIdentity(
  token: string,
  ids: string[],
  names: string[]
): boolean {
  const t = norm(token);
  if (!t) return false;
  if (ids.some((id) => id === token || norm(id) === t)) return true;
  // Names are matched with '_' as a space, mirroring the server-side name lookup.
  return names.some((n) => nameTokenMatches(token, n));
}

function messageHas(msg: SearchableMessage, h: HasFilter): boolean {
  switch (h) {
    case "link":
      return Boolean(
        msg.hasLink || /https?:\/\//i.test(msg.content)
      );
    case "embed":
      return Boolean(msg.hasEmbeds);
    case "file":
      return Boolean(
        msg.hasFile ||
          msg.hasAttachments ||
          (msg.attachmentFilenames && msg.attachmentFilenames.length > 0)
      );
    case "image":
      return Boolean(msg.hasImage);
    case "video":
      return Boolean(msg.hasVideo);
    case "sound":
      return Boolean(msg.hasSound);
    case "sticker":
      return Boolean(msg.hasSticker);
    case "poll":
      return Boolean(msg.hasPoll);
    default:
      return false;
  }
}

/** Returns true if message matches all filters in the parsed query. */
export function messageMatchesQuery(
  msg: SearchableMessage,
  q: ParsedSearchQuery
): boolean {
  const created =
    msg.createdAt instanceof Date ? msg.createdAt : new Date(msg.createdAt);

  if (q.before && created >= q.before) return false;
  if (q.after && created <= q.after) return false;
  if (q.during) {
    const start = startOfDay(q.during);
    const end = endOfDay(q.during);
    if (created < start || created > end) return false;
  }

  if (q.from.length > 0) {
    const ok = q.from.some((t) =>
      matchesIdentity(
        t,
        [msg.authorId],
        [
          msg.authorUsername,
          msg.authorDisplayName || "",
          msg.authorName || "",
        ].filter(Boolean)
      )
    );
    if (!ok) return false;
  }

  if (q.mentions.length > 0) {
    const ids = msg.mentionUserIds || [];
    const ok = q.mentions.some((t) => matchesIdentity(t, ids, ids));
    if (!ok) return false;
  }

  if (q.in.length > 0) {
    const ok = q.in.some((t) =>
      matchesIdentity(
        t,
        [msg.channelId],
        [msg.channelName || ""].filter(Boolean)
      )
    );
    if (!ok) return false;
  }

  if (q.character.length > 0) {
    const ok = q.character.some((t) =>
      matchesIdentity(
        t,
        [msg.characterPresetId || ""].filter(Boolean),
        [msg.characterPresetName || ""].filter(Boolean)
      )
    );
    if (!ok) return false;
  }

  for (const h of q.has) {
    if (!messageHas(msg, h)) return false;
  }

  if (q.keywords.length > 0) {
    // Keywords match message text and attachment filenames only — people are
    // searched explicitly with from:/mentions:.
    const hay = [msg.content, ...(msg.attachmentFilenames || [])]
      .join("\n")
      .toLowerCase();
    for (const kw of q.keywords) {
      if (!hay.includes(kw.toLowerCase())) return false;
    }
  }

  return true;
}

/**
 * Times a message: epoch ms, or NaN-safe fallback for malformed rows.
 */
function timeOf(m: SearchableMessage): number {
  return m.createdAt instanceof Date
    ? m.createdAt.getTime()
    : Date.parse(m.createdAt);
}

/**
 * Order results the way the API's SQL does (`sortSearchResults` is the pure
 * spec of that order, and the route orders in SQL so paging can use a cursor).
 *
 * Ties always break on the message id (Discord snowflakes, compared as
 * bigints) so equal timestamps have ONE deterministic order — without it, two
 * pages of a paged search could repeat or skip rows sharing a timestamp.
 */
export function sortSearchResults<T extends SearchableMessage>(
  messages: T[],
  q: ParsedSearchQuery
): T[] {
  const copy = [...messages];
  if (q.sort === "reactions") {
    copy.sort((a, b) => {
      const diff = (b.reactionCount ?? 0) - (a.reactionCount ?? 0);
      if (diff !== 0) return diff;
      const t = timeOf(b) - timeOf(a);
      if (t !== 0) return t;
      return -compareMessageIds(a.id, b.id);
    });
    return copy;
  }
  const oldestFirst = q.sort === "oldest";
  copy.sort((a, b) => {
    const t = oldestFirst ? timeOf(a) - timeOf(b) : timeOf(b) - timeOf(a);
    if (t !== 0) return t;
    return oldestFirst
      ? compareMessageIds(a.id, b.id)
      : -compareMessageIds(a.id, b.id);
  });
  return copy;
}

/** Filter then sort a list (pure). */
export function filterAndSortMessages<T extends SearchableMessage>(
  messages: T[],
  q: ParsedSearchQuery
): T[] {
  return sortSearchResults(
    messages.filter((m) => messageMatchesQuery(m, q)),
    q
  );
}

/** Build a Discord message deep link. */
export function discordMessageUrl(
  guildId: string | null | undefined,
  channelId: string,
  messageId: string
): string {
  const g = guildId || "@me";
  return `https://discord.com/channels/${g}/${channelId}/${messageId}`;
}

/** Minimal split range for preset resolution (snowflake-ordered). */
export type SplitPresetRange = {
  sectionId: string;
  discordUserId: string;
  startMessageId: string;
  endMessageId: string;
  characterPresetId: string;
  characterPresetName: string;
};

export type SpeakerPresetRef = {
  discordUserId: string;
  sectionId: string | null;
  /** Campaign (chapter) scope; null unless this ref is campaign-scoped. */
  chapterId: string | null;
  characterPresetId: string;
  characterPresetName: string;
};

function compareMessageIds(a: string, b: string): number {
  try {
    const ba = BigInt(a);
    const bb = BigInt(b);
    if (ba < bb) return -1;
    if (ba > bb) return 1;
    return 0;
  } catch {
    return a < b ? -1 : a > b ? 1 : 0;
  }
}

function messageInSplitRange(
  messageId: string,
  startMessageId: string,
  endMessageId: string
): boolean {
  return (
    compareMessageIds(messageId, startMessageId) >= 0 &&
    compareMessageIds(messageId, endMessageId) <= 0
  );
}

/**
 * Resolve character preset for a message: active CharacterSplit wins over
 * section/campaign/global SpeakerOverride. Used by archive search character:/preset:.
 */
export function resolveMessageCharacterPreset(opts: {
  messageId: string;
  authorId: string;
  sectionId: string | null | undefined;
  /** Campaign (chapter) of the message's section, when known. */
  chapterId?: string | null;
  splits: SplitPresetRange[];
  speakers: SpeakerPresetRef[];
}): { characterPresetId: string; characterPresetName: string } | null {
  const { messageId, authorId, sectionId, chapterId, splits, speakers } = opts;

  if (sectionId) {
    for (const s of splits) {
      if (s.sectionId !== sectionId) continue;
      if (s.discordUserId !== authorId) continue;
      if (messageInSplitRange(messageId, s.startMessageId, s.endMessageId)) {
        return {
          characterPresetId: s.characterPresetId,
          characterPresetName: s.characterPresetName,
        };
      }
    }
  }

  // Prefer section-scoped speaker, then campaign (chapter), then global.
  // A campaign row has sectionId null but chapterId set, so both columns must be
  // checked before calling a row global.
  let global: SpeakerPresetRef | null = null;
  let campaign: SpeakerPresetRef | null = null;
  for (const sp of speakers) {
    if (sp.discordUserId !== authorId) continue;
    if (sectionId && sp.sectionId === sectionId) {
      return {
        characterPresetId: sp.characterPresetId,
        characterPresetName: sp.characterPresetName,
      };
    }
    if (chapterId && sp.sectionId == null && sp.chapterId === chapterId) {
      campaign = sp;
    }
    if (sp.sectionId == null && sp.chapterId == null) global = sp;
  }
  const winner = campaign ?? global;
  if (winner) {
    return {
      characterPresetId: winner.characterPresetId,
      characterPresetName: winner.characterPresetName,
    };
  }
  return null;
}
