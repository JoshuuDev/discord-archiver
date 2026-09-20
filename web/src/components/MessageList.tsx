"use client";
import { withBasePath } from "@/lib/basePath";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { MoreHorizontal } from "lucide-react";
import {
  formatDiscordTimestamp,
  MESSAGE_FLAG_HAS_SNAPSHOT,
  MESSAGE_TYPE_CHAT_INPUT_COMMAND,
  MESSAGE_TYPE_CONTEXT_MENU_COMMAND,
  cn,
} from "@/lib/utils";
import {
  discordMarkdownToHtml,
  type DiscordMarkdownOptions,
} from "@/lib/discordMarkdown";
import type { MessageDto } from "@/lib/messages";
import { COPY } from "@/lib/copy";
import {
  readLocalSettings,
  SETTINGS_CHANGED_EVENT,
  type UserSettings,
} from "@/lib/settings";
import {
  captureListScroll,
  isCapturableListScroll,
  loadSharedSectionScroll,
  restoreListScroll,
  saveSharedSectionScroll,
  type ScrollSnapshot,
} from "@/lib/scrollPosition";
import {
  canLoadOlder,
  mergeOlderMessages,
  shouldLoadOlder,
  OLDER_PAGE_SIZE,
} from "@/lib/messagePaging";
import { discordMessageUrl } from "@/lib/searchQuery";
import { copyImageOrUrl, copyTextToClipboard } from "@/lib/clipboard";
import { canAccessAdmin } from "@/lib/roles";
import type { AppRole } from "@prisma/client";
import { z } from "zod";
import { EmbedCard, type DiscordEmbed } from "./EmbedCard";
import { LazyImage } from "./LazyImage";
import { ImageInspect, type InspectImageInfo } from "./ImageInspect";
import { getGifMediaFromEmbed, isGifProviderEmbed, stripGifProviderUrls } from "@/lib/gifEmbeds";
import { isVideoAttachment } from "@/lib/videoEmbed";
import {
  MessageContextMenu,
  type ContextMenuItem,
} from "./MessageContextMenu";
import { EditSpeakerModal } from "./EditSpeakerModal";
import {
  SeparateCharacterFlow,
  type SelectMode,
  type SeparateStep,
} from "./SeparateCharacterFlow";
import { toggleSelected, unionRangeSelection } from "@/lib/characterSelection";
import { useToast } from "./Toast";

interface Props {
  initialMessages: MessageDto[];
  sectionId: string;
  initialHasMore: boolean;
  initialNextCursor: string | null;
  mode?: "read" | "edit";
  sectionVersion?: number;
  globalVersion?: number;
  /** Campaign (chapter) of this section — edit mode only. */
  chapterId?: string | null;
  chapterName?: string | null;
  chapterSectionCount?: number;
  chapterVersion?: number;
}

/**
 * How long a restore keeps re-applying while the content settles, before giving
 * up and letting the reader's position be persisted again.
 */
const RESTORE_DEADLINE_MS = 5000;

/**
 * How long the restored position must hold still before persistence resumes: a
 * refresh commits its (usually shorter) list a frame or more after the reload,
 * and the clamp that follows must not be mistaken for the reader's position.
 */
const RESTORE_SETTLE_MS = 300;

function flashMessageRow(el: HTMLElement) {
  if (el.classList.contains("bg-[rgba(88,101,242,0.25)]")) return;
  const reduce =
    globalThis.window !== undefined &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({
    behavior: reduce ? "auto" : "smooth",
    block: "center",
  });
  el.classList.remove("msg-search-flash");
  void el.offsetWidth;
  el.classList.add("msg-search-flash");
  const ms = reduce ? 400 : 800;
  window.setTimeout(() => {
    el.classList.remove("msg-search-flash");
  }, ms);
}

function GifEmbedMedia({
  embed,
  createdAt,
  onInspect,
}: {
  embed: DiscordEmbed;
  createdAt: string;
  onInspect: (info: InspectImageInfo) => void;
}) {
  const media = getGifMediaFromEmbed(embed);
  const fallbackUrl = embed.url || media?.src || "";
  const [dead, setDead] = useState(!media && Boolean(fallbackUrl));
  const filename = `${(embed.provider?.name || "gif").toLowerCase()}.gif`;

  if (dead || !media) {
    if (!fallbackUrl) return null;
    return (
      <div className="bg-[#2b2d31] border border-[#1e1f22] rounded px-3 py-2 max-w-full">
        <a
          href={fallbackUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#00a8fc] break-all text-sm"
        >
          {fallbackUrl}
        </a>
        <div className="text-xs text-[var(--discord-muted)]">
          Image possibly removed
        </div>
      </div>
    );
  }

  if (media.kind === "video") {
    return (
      <video
        src={media.src}
        autoPlay
        loop
        muted
        playsInline
        width={media.width ?? undefined}
        height={media.height ?? undefined}
        className="rounded max-h-80 max-w-full sm:max-w-md object-contain bg-transparent cursor-zoom-in"
        style={{ maxHeight: 320 }}
        onError={() => setDead(true)}
        onClick={() =>
          onInspect({
            src: media.src,
            filename,
            createdAt,
            width: media.width,
            height: media.height,
            size: null,
          })
        }
      />
    );
  }

  return (
    <button
      type="button"
      className="p-0 border-0 bg-transparent cursor-zoom-in max-w-full"
      onClick={() =>
        onInspect({
          src: media.src,
          filename,
          createdAt,
          width: media.width,
          height: media.height,
          size: null,
        })
      }
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={media.src}
        alt={embed.provider?.name || embed.title || "GIF"}
        width={media.width ?? undefined}
        height={media.height ?? undefined}
        className="rounded max-h-80 max-w-full object-contain"
        style={{ maxHeight: 320 }}
        onError={() => setDead(true)}
      />
    </button>
  );
}

function Content({
  content,
  mdOpts,
}: {
  content: string;
  mdOpts: DiscordMarkdownOptions;
}) {
  if (!content) return null;
  const html = discordMarkdownToHtml(content, mdOpts);

  // Spoiler click-to-reveal (event delegation)
  return (
    <div
      className="text-[15px] leading-[1.375] text-[var(--discord-text)] break-words discord-content"
      dangerouslySetInnerHTML={{ __html: html }}
      onClick={(e) => {
        const t = e.target;
        if (!(t instanceof HTMLElement)) return;
        if (t.classList.contains("discord-spoiler")) {
          t.classList.toggle("revealed");
        }
      }}
    />
  );
}

function stripMdLite(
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

/** Loose shape of the interaction fields on a message `raw` JSON snapshot. */
const interactionInfoSchema = z
  .object({
    interaction: z
      .object({
        name: z.string().optional(),
        user: z
          .object({
            username: z.string().optional(),
            globalName: z.string().nullable().optional(),
          })
          .optional(),
      })
      .optional(),
    interactionMetadata: z
      .object({
        name: z.string().nullable().optional(),
        user: z
          .object({
            username: z.string().optional(),
            globalName: z.string().nullable().optional(),
          })
          .optional(),
      })
      .optional(),
  })
  .catch({});

function interactionInfo<T>(raw: T): { userName: string; command: string } | null {
  const r = interactionInfoSchema.parse(raw);
  const name = r.interaction?.name || r.interactionMetadata?.name || null;
  const user =
    r.interaction?.user?.globalName ||
    r.interaction?.user?.username ||
    r.interactionMetadata?.user?.globalName ||
    r.interactionMetadata?.user?.username ||
    null;
  if (!name && !user) return null;
  return {
    userName: user || "Someone",
    command: name ? (name.startsWith("/") ? name : `/${name}`) : "/command",
  };
}

/** Loose shape of the messageSnapshots field on a message `raw` JSON snapshot. */
const messageSnapshotsSchema = z
  .object({
    messageSnapshots: z
      .array(
        z.object({
          message: z
            .object({
              content: z.string().optional(),
              author: z
                .object({
                  username: z.string().optional(),
                  globalName: z.string().nullable().optional(),
                  avatar: z.string().nullable().optional(),
                })
                .optional(),
              embeds: z.array(z.unknown()).optional(),
              attachments: z.array(z.unknown()).optional(),
            })
            .optional(),
        })
      )
      .optional(),
  })
  .catch({});

function messageSnapshots<T>(raw: T): {
  authorName: string;
  authorAvatar: string | null;
  content: string;
  embeds: DiscordEmbed[];
  attachments: {
    id: string;
    url: string;
    name?: string;
    contentType?: string | null;
    width?: number | null;
    height?: number | null;
    spoiler?: boolean;
  }[];
}[] {
  const parsed = messageSnapshotsSchema.parse(raw);
  const snaps = parsed.messageSnapshots;
  if (!snaps) return [];
  // SAFETY: snapshot embeds/attachments are JSON copies of discord.js
  // toJSON() output written by the extractor; EmbedCard reads only optional
  // fields, so any older/malformed shapes degrade to missing fields.
  return snaps
    .map((s) => s.message)
    .filter(Boolean)
    .map((m) => ({
      authorName: m!.author?.globalName || m!.author?.username || "Unknown",
      authorAvatar: m!.author?.avatar ?? null,
      content: m!.content || "",
      embeds: (m!.embeds || []) as DiscordEmbed[],
      attachments: (m!.attachments || []) as {
        id: string;
        url: string;
        name?: string;
        contentType?: string | null;
        width?: number | null;
        height?: number | null;
        spoiler?: boolean;
      }[],
    }));
}

function embedsFromRaw<T>(raw: T): DiscordEmbed[] {
  const parsed = z
    .object({ embeds: z.array(z.unknown()).optional() })
    .catch({})
    .parse(raw);
  // SAFETY: embed JSON comes from the extractor's discord.js toJSON() output;
  // EmbedCard reads only optional fields, so unknown entries degrade safely.
  return parsed.embeds ? (parsed.embeds as DiscordEmbed[]) : [];
}

function stickersFromRaw<T>(raw: T): { id: string; name: string; url: string }[] {
  const parsed = z
    .object({ stickers: z.array(z.unknown()).optional() })
    .catch({})
    .parse(raw);
  const stickers = parsed.stickers;
  if (!Array.isArray(stickers)) return [];
  // SAFETY: sticker JSON comes from the extractor's discord.js toJSON()
  // output; the renderer reads only id/name/url, tolerating odd shapes.
  return stickers as { id: string; name: string; url: string }[];
}

export function MessageList({
  initialMessages,
  sectionId,
  initialHasMore,
  initialNextCursor,
  mode = "read",
  sectionVersion = 0,
  globalVersion = 0,
  chapterId = null,
  chapterName = null,
  chapterSectionCount = 0,
  chapterVersion = 0,
}: Props) {
  const router = useRouter();
  const { toast } = useToast();
  const { data: session } = useSession();
  const role =
    // SAFETY: the session role is written by the auth callback from the DB
    // role column, whose values are the AppRole enum; the cast only bridges
    // next-auth's string-typed session field.
    (session?.user?.role as AppRole | null | undefined) ?? null;
  const isAdmin = canAccessAdmin(role);

  const [messages, setMessages] = useState(initialMessages);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [nextCursor, setNextCursor] = useState(initialNextCursor);
  const [loading, setLoading] = useState(false);
  /** Older messages exist above the loaded window (scroll-up paging). */
  const [hasMoreBefore, setHasMoreBefore] = useState(false);
  /** The oldest loaded message: the cursor a scroll-up pages back from. */
  const [prevCursor, setPrevCursor] = useState<string | null>(
    initialMessages[0]?.id ?? null
  );
  const [loadingOlder, setLoadingOlder] = useState(false);
  /** Bumped per prepend so the correction runs once per commit, not per render. */
  const [prependTick, setPrependTick] = useState(0);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const loadingRef = useRef(false);
  const loadingOlderRef = useRef(false);
  const topSentinelRef = useRef<HTMLDivElement | null>(null);
  /** The section the container currently shows; read by the leaving effect. */
  const sectionIdRef = useRef(sectionId);
  /** The section the previous layout pass settled on (detects a section switch). */
  const prevSectionRef = useRef<string | null>(null);
  /**
   * Last position seen for the section on screen, recorded from the scroll
   * listener instead of read from the container on demand: a navigation swaps
   * another session's content (or resets the scroll) into the same DOM node
   * before the effect cleanup runs, and capturing then would save "top of page"
   * over the position the reader actually left.
   */
  const liveScroll = useRef<{ sectionId: string; snapshot: ScrollSnapshot } | null>(
    null
  );
  /** True from the moment a prepend starts until its scroll correction lands. */
  const adjustingScroll = useRef(false);
  /** Where the reader was looking before a prepend; applied in the layout effect. */
  const pendingAnchor = useRef<ScrollSnapshot | null>(null);
  const longPressTimer = useRef<number | null>(null);
  const skipScrollReset = useRef(false);
  const didRestoreScroll = useRef(false);
  /** True once this section's position has been restored; gates persistence. */
  const scrollReady = useRef(false);
  /** A restore that the loaded pages could not reach yet; retried as they load. */
  const pendingRestore = useRef<{ snap: ScrollSnapshot; deadline: number } | null>(
    null
  );
  /** Bumped per restore so a superseded one stops touching state. */
  const restoreToken = useRef(0);
  /** Bumped to re-run the restore verifier after an async window fetch. */
  const [restoreTick, setRestoreTick] = useState(0);
  const flashedHashId = useRef<string | null>(null);

  const [settings, setSettings] = useState<UserSettings>(readLocalSettings);
  const [inspectImage, setInspectImage] = useState<InspectImageInfo | null>(null);
  const [editContentMsg, setEditContentMsg] = useState<MessageDto | null>(null);
  const [editContentDraft, setEditContentDraft] = useState("");

  // Editor state
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    message: MessageDto;
    kind: "message" | "profile";
  } | null>(null);
  const [editSpeakerMsg, setEditSpeakerMsg] = useState<MessageDto | null>(null);
  const [splitOrigin, setSplitOrigin] = useState<MessageDto | null>(null);
  const [splitActive, setSplitActive] = useState(false);
  const [editSplitId, setEditSplitId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selectMode, setSelectMode] = useState<SelectMode>("select");
  const [rangeAnchorId, setRangeAnchorId] = useState<string | null>(null);
  const [shiftHeld, setShiftHeld] = useState(false);
  const [splitStep, setSplitStep] = useState<SeparateStep>("mode");
  /** Selection captured when the current range started (ranges add, never replace). */
  const rangeBaselineRef = useRef<Set<string>>(new Set());
  const [sv, setSv] = useState(sectionVersion);
  const [gv, setGv] = useState(globalVersion);

  const isEdit = mode === "edit";

  const shiftRangeActive =
    isEdit && splitActive && splitStep === "select" && shiftHeld;
  const effectiveMode: SelectMode = shiftRangeActive ? "hover" : selectMode;

  /** Commit the in-progress range, keeping everything already selected. */
  const commitRange = useCallback(
    (endMsg?: MessageDto) => {
      if (!rangeAnchorId || !splitOrigin) return;
      const next = endMsg
        ? unionRangeSelection(
            rangeBaselineRef.current,
            messages,
            rangeAnchorId,
            endMsg.id,
            splitOrigin.authorId
          )
        : new Set(selectedIds); // Shift released: keep what is highlighted
      rangeBaselineRef.current = next;
      setSelectedIds(next);
      setRangeAnchorId(null);
    },
    [rangeAnchorId, splitOrigin, messages, selectedIds]
  );

  // Keyup must see the live anchor without re-subscribing on every change.
  const commitRangeRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    commitRangeRef.current = () => commitRange();
  }, [commitRange]);

  const clearSelection = useCallback(() => {
    rangeBaselineRef.current = new Set();
    setRangeAnchorId(null);
    setSelectedIds(new Set());
  }, []);

  // Shift held on the Separate Character Select step = temporary range mode.
  // Listeners only exist while the tool is on that step, and never fire while
  // the user is typing.
  useEffect(() => {
    if (!isEdit || !splitActive || splitStep !== "select") {
      setShiftHeld(false);
      return;
    }
    const isTypingTarget = (t: EventTarget | null) =>
      t instanceof HTMLElement &&
      (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Shift" || isTypingTarget(e.target)) return;
      setShiftHeld(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key !== "Shift") return;
      setShiftHeld(false);
      commitRangeRef.current?.();
    };
    const onBlur = () => setShiftHeld(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [isEdit, splitActive, splitStep]);

  useEffect(() => {
    setSettings(readLocalSettings());
    const onSettings = (e: Event) => {
      if (!(e instanceof CustomEvent)) return;
      // SAFETY: SETTINGS_CHANGED_EVENT is dispatched by src/lib/settings.ts
      // with the parsed UserSettings object as its detail.
      const detail = e.detail as UserSettings;
      if (detail) setSettings(detail);
      else setSettings(readLocalSettings());
    };
    window.addEventListener(SETTINGS_CHANGED_EVENT, onSettings);
    return () => window.removeEventListener(SETTINGS_CHANGED_EVENT, onSettings);
  }, []);

  // Persist scroll while navigating / before unload. Two writes must never
  // happen: from a container React has already detached (it reads 0 with no
  // rows, which would wipe the section's real position), and before this
  // section's position has been restored (a half-restored position would wipe
  // it just the same).
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    /**
     * Record where the reader is. Runs off the scroll events, so the value
     * survives a navigation that replaces this section's content (or resets the
     * container) before the cleanup below runs.
     */
    const capture = () => {
      // Mid-prepend the container holds the pre-correction position (older rows
      // just landed above the anchor): that is not a spot the reader is in.
      if (adjustingScroll.current) return;
      if (sectionIdRef.current !== sectionId) return; // another section is on screen
      if (!isCapturableListScroll(el)) return;
      liveScroll.current = { sectionId, snapshot: captureListScroll(el) };
    };
    const persist = () => {
      capture();
      const recorded = liveScroll.current;
      if (!recorded || recorded.sectionId !== sectionId) return;
      if (!scrollReady.current) return;
      saveSharedSectionScroll(sectionId, recorded.snapshot);
    };
    el.addEventListener("scroll", capture, { passive: true });
    window.addEventListener("pagehide", persist);
    return () => {
      persist();
      el.removeEventListener("scroll", capture);
      window.removeEventListener("pagehide", persist);
    };
  }, [sectionId, messages.length]);

  useLayoutEffect(() => {
    sectionIdRef.current = sectionId;
  }, [sectionId]);

  /**
   * A section→section navigation reuses this container node, which still holds
   * the outgoing session's offset — and a passive reset paints one frame of it
   * (clamped to the new session's bottom). Reset before paint whenever this
   * arrival has no position to restore; when it has one, the verifier below
   * applies it instead.
   */
  useLayoutEffect(() => {
    if (prevSectionRef.current === null) {
      prevSectionRef.current = sectionId; // first mount: a fresh node starts at 0
      return;
    }
    if (prevSectionRef.current === sectionId) return;
    prevSectionRef.current = sectionId;
    if (loadSharedSectionScroll(sectionId)) return;
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [sectionId]);

  /**
   * Load the window around a saved anchor that is not in the first page — the
   * same fetch the #msg- deep link uses — so a position deep in a long section
   * is reachable instead of clamping to the end of page one. Only applies while
   * its restore is still pending.
   */
  const loadAnchorWindow = useCallback(
    async (snap: ScrollSnapshot): Promise<boolean> => {
      const anchorId = snap.anchorMessageId;
      if (!anchorId) return false;
      const token = restoreToken.current;
      try {
        const res = await fetch(
          withBasePath(
            `/api/sections/${sectionId}/messages?around=${encodeURIComponent(anchorId)}&limit=50`
          )
        );
        if (!res.ok) return false;
        const data = (await res.json()) as {
          messages: MessageDto[];
          nextCursor: string | null;
          hasMore: boolean;
          prevCursor: string | null;
          hasMoreBefore: boolean;
        };
        if (token !== restoreToken.current) return false;
        if (pendingRestore.current?.snap !== snap) return false;
        if (!data.messages?.some((m) => m.id === anchorId)) return false;
        setMessages(data.messages);
        setNextCursor(data.nextCursor);
        setHasMore(data.hasMore);
        // The window carries a little context above the anchor and knows
        // whether the session continues further back.
        setPrevCursor(data.prevCursor ?? data.messages[0]?.id ?? null);
        setHasMoreBefore(Boolean(data.hasMoreBefore));
        return true;
      } catch {
        return false;
      }
    },
    [sectionId]
  );

  // Reset restore flags when the section changes, before anything decides
  // anything about the new section.
  useEffect(() => {
    didRestoreScroll.current = false;
    scrollReady.current = false;
    pendingRestore.current = null;
    restoreToken.current += 1;
    flashedHashId.current = null;
    pendingAnchor.current = null;
    adjustingScroll.current = false;
    setHasMoreBefore(false);
    setPrevCursor(null);
  }, [sectionId]);

  // Reset when section changes; keep scroll across editor enter/exit and edit completion
  useEffect(() => {
    setMessages(initialMessages);
    setHasMore(initialHasMore);
    setNextCursor(initialNextCursor);
    // A fresh server page always starts at the session's first message, so the
    // backward cursor restarts there too (a deep restore re-sets it below).
    setPrevCursor(initialMessages[0]?.id ?? null);
    setHasMoreBefore(false);
    setSv(sectionVersion);
    setGv(globalVersion);

    // Start a restore on first paint for a section and after an edit reload
    // (reload() clears scrollReady first). Later prop updates — a router.refresh
    // that did not come from an editor reload — leave the position alone.
    const shouldRestore = skipScrollReset.current || !didRestoreScroll.current;
    skipScrollReset.current = false;
    if (!shouldRestore) {
      if (!pendingRestore.current) scrollReady.current = true;
      return;
    }
    didRestoreScroll.current = true;

    const snap = loadSharedSectionScroll(sectionId);
    if (!snap) {
      if (listRef.current) listRef.current.scrollTop = 0;
      pendingRestore.current = null;
      scrollReady.current = true;
      return;
    }

    // Hand it to the verifier below, which applies it against the content that
    // is actually mounted and only then lets persistence resume.
    pendingRestore.current = { snap, deadline: Date.now() + RESTORE_DEADLINE_MS };
    setRestoreTick((n) => n + 1);
  }, [
    sectionId,
    initialMessages,
    initialHasMore,
    initialNextCursor,
    sectionVersion,
    globalVersion,
  ]);

  // Apply a pending restore against the mounted content, and re-apply it every
  // time that content changes. A refresh commits its new props (usually a
  // shorter list) a frame or more after the effect above runs, so restoring
  // immediately "succeeds" against the outgoing DOM and the incoming list then
  // clamps it — that clamp would overwrite the saved position if persistence had
  // already resumed. So the gate stays shut until the content has held still.
  useEffect(() => {
    const pending = pendingRestore.current;
    if (!pending) return;
    const el = listRef.current;
    if (!el) return;

    const settle = () => {
      if (pendingRestore.current !== pending) return;
      pendingRestore.current = null;
      scrollReady.current = true;
      // Settling only moves refs, so nothing would re-render. Bump the tick: it
      // re-runs this verifier (a no-op once nothing is pending) and, with it,
      // the scroll-up check — a reader parked at the top while the restore was
      // pending must not have to nudge the page to get older messages.
      setRestoreTick((n) => n + 1);
    };

    if (Date.now() > pending.deadline) {
      settle();
      return;
    }

    if (restoreListScroll(el, pending.snap) === "none") {
      // The saved message is not in this page: fetch its window, then re-verify.
      // The deadline bounds this, so the gate cannot stay shut if that fails.
      void loadAnchorWindow(pending.snap).then((loaded) => {
        if (loaded && pendingRestore.current === pending) {
          setRestoreTick((n) => n + 1);
        }
      });
      const giveUp = window.setTimeout(
        settle,
        Math.max(0, pending.deadline - Date.now())
      );
      return () => window.clearTimeout(giveUp);
    }

    // Applied (or as close as this content allows): settle once it holds still.
    const timer = window.setTimeout(settle, RESTORE_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [messages.length, hasMore, restoreTick, loadAnchorWindow]);

  // Deep-link hash #msg-id — scroll + flash. Retries after pages load, and
  // fetches an around-window if the target is not in the first page.
  useEffect(() => {
    if (globalThis.window === undefined) return;
    let cancelled = false;
    const flash = (el: HTMLElement, id: string) => {
      if (flashedHashId.current === id) return;
      flashedHashId.current = id;
      flashMessageRow(el);
    };
    const tryHash = async (force = false) => {
      const hash = window.location.hash;
      if (!hash.startsWith("#msg-")) return;
      const id = hash.slice(5);
      if (force) flashedHashId.current = null;
      const existing = document.getElementById(`msg-${id}`);
      if (existing) {
        flash(existing, id);
        return;
      }
      try {
        const res = await fetch(
          withBasePath(
            `/api/sections/${sectionId}/messages?around=${encodeURIComponent(id)}&limit=50`
          )
        );
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          messages: MessageDto[];
          nextCursor: string | null;
          hasMore: boolean;
          prevCursor: string | null;
          hasMoreBefore: boolean;
        };
        if (cancelled || !data.messages?.some((m) => m.id === id)) return;
        setMessages(data.messages);
        setNextCursor(data.nextCursor);
        setHasMore(data.hasMore);
        setPrevCursor(data.prevCursor ?? data.messages[0]?.id ?? null);
        setHasMoreBefore(Boolean(data.hasMoreBefore));
        requestAnimationFrame(() => {
          if (cancelled) return;
          const el = document.getElementById(`msg-${id}`);
          if (el) flash(el, id);
        });
      } catch {
        // leave the first page as-is
      }
    };
    const t = window.setTimeout(() => {
      void tryHash();
    }, 80);
    const onHash = () => {
      void tryHash(true);
    };
    window.addEventListener("hashchange", onHash);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
      window.removeEventListener("hashchange", onHash);
    };
  }, [messages.length, sectionId]);

  const reload = useCallback(() => {
    if (listRef.current) {
      saveSharedSectionScroll(sectionId, captureListScroll(listRef.current));
    }
    skipScrollReset.current = true;
    // The refresh replaces the list with its first page, which clamps the
    // scroll position and fires a scroll event: gate persistence until the
    // restore has run, or that clamp overwrites the snapshot saved above.
    scrollReady.current = false;
    router.refresh();
  }, [router, sectionId]);

  async function copyText(label: string, value: string) {
    if (!value) {
      toast(`Nothing to copy for ${label}`, "error");
      return;
    }
    const ok = await copyTextToClipboard(value);
    if (ok) toast(`${label} copied`, "success");
    else toast(`Could not copy ${label}`, "error");
  }

  async function copyProfileImage(url: string) {
    if (!url) {
      toast("No profile image URL", "error");
      return;
    }
    const result = await copyImageOrUrl(url);
    if (result === "image") toast("Profile image copied", "success");
    else if (result === "url") toast("Profile image link copied", "success");
    else toast("Could not copy profile image", "error");
  }

  const developerOptions = Boolean(settings.developerOptions);

  const loadMore = useCallback(async () => {
    if (!hasMore || !nextCursor || loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    try {
      const res = await fetch(withBasePath(`/api/sections/${sectionId}/messages?cursor=${encodeURIComponent(nextCursor)}&limit=50`));
      if (!res.ok) throw new Error("Failed to load messages");
      // SAFETY: this response is produced by our own
      // /api/sections/[id]/messages route; the cast restates its envelope.
      const data = (await res.json()) as {
        messages: MessageDto[];
        nextCursor: string | null;
        hasMore: boolean;
      };
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const add = data.messages.filter((m) => !seen.has(m.id));
        return [...prev, ...add];
      });
      setNextCursor(data.nextCursor);
      setHasMore(data.hasMore);
    } catch (err) {
      console.error(err);
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [hasMore, nextCursor, sectionId]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) void loadMore();
      },
      { root: listRef.current, rootMargin: "200px" }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [loadMore, messages.length]);

  /**
   * Re-anchor the reader on the row they were looking at before a prepend, so
   * older messages landing above them never move the viewport. Runs in a layout
   * effect — after React commits the prepend, before paint — because a passive
   * effect would show one frame of the shifted list.
   */
  const adjustScroll = useCallback(() => {
    const anchor = pendingAnchor.current;
    pendingAnchor.current = null;
    adjustingScroll.current = false;
    if (!anchor) return;
    restoreListScroll(listRef.current, anchor);
  }, []);

  useLayoutEffect(() => {
    adjustScroll();
  }, [prependTick, adjustScroll]);

  /**
   * The mirror of loadMore: page backwards from the oldest loaded message. Used
   * whenever the reader is not at the start of the session — a search hit, a
   * deep link, a restored position, an editor-save reload — and keeps going
   * until the session's first message is on screen.
   */
  const loadOlder = useCallback(async () => {
    const cursor = prevCursor;
    if (
      !canLoadOlder({
        hasMoreBefore,
        loadingOlder: loadingOlderRef.current,
        restorePending: pendingRestore.current !== null,
        scrollReady: scrollReady.current,
        previousId: cursor,
      })
    )
      return;
    const el = listRef.current;
    if (!el || !cursor) return;

    // Where the reader is looking now: everything below this row is about to be
    // pushed down by the height of the page we prepend.
    pendingAnchor.current = captureListScroll(el);
    loadingOlderRef.current = true;
    adjustingScroll.current = true;
    setLoadingOlder(true);
    try {
      const res = await fetch(
        withBasePath(
          `/api/sections/${sectionId}/messages?before=${encodeURIComponent(cursor)}&limit=${OLDER_PAGE_SIZE}`
        )
      );
      if (!res.ok) throw new Error("Failed to load older messages");
      // SAFETY: this response is produced by our own
      // /api/sections/[id]/messages route; the cast restates its envelope.
      const data = (await res.json()) as {
        messages: MessageDto[];
        prevCursor: string | null;
        hasMoreBefore: boolean;
      };
      if (!data.messages?.length) {
        // Nothing left above: the reader has reached the session's first message.
        setHasMoreBefore(false);
        adjustScroll();
        return;
      }
      setMessages((prev) => mergeOlderMessages(data.messages, prev));
      setPrevCursor(data.prevCursor ?? data.messages[0]?.id ?? null);
      setHasMoreBefore(data.hasMoreBefore);
      // Triggers the correction once the prepend has been committed.
      setPrependTick((n) => n + 1);
    } catch (err) {
      console.error(err);
      // Remember which page failed: the post-commit checks would otherwise
      // refetch it on every render (attempt -> failure -> render -> attempt).
      // A real scroll from the reader retries it on purpose.
      olderFailure.current = cursor;
      adjustScroll();
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  }, [hasMoreBefore, prevCursor, sectionId, adjustScroll]);

  /** Older cursor whose page failed to load; auto-checks wait for a different one. */
  const olderFailure = useRef<string | null>(null);

  /**
   * The scroll-up trigger, level-triggered: whenever the container sits within
   * OLDER_TRIGGER_PX of the top of the loaded window, the next older page
   * starts. The old IntersectionObserver only fired on band crossings, so a
   * load refused while a gate was shut (restore pending, page already in
   * flight) was never retried — the reader had to scroll away from the top and
   * come back to make the trigger fire again.
   */
  const maybeLoadOlder = useCallback(
    (opts?: { retryFailed?: boolean }) => {
      const el = listRef.current;
      if (!el) return;
      if (!shouldLoadOlder({ scrollTop: el.scrollTop })) return;
      if (
        !opts?.retryFailed &&
        olderFailure.current !== null &&
        olderFailure.current === prevCursor
      ) {
        return; // this page is known-bad; wait for a scroll or a new cursor
      }
      if (opts?.retryFailed) olderFailure.current = null;
      void loadOlder();
    },
    [loadOlder, prevCursor]
  );

  // Reader-driven scroll: also the only path that retries a page that failed.
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const onScroll = () => maybeLoadOlder({ retryFailed: true });
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [maybeLoadOlder, sectionId]);

  // ...and once after every commit that can change the picture: a page landed,
  // a gate opened (restore settled, fetch finished), the window was reloaded.
  // Without this a reader parked at the top of the window would sit there.
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const raf = requestAnimationFrame(() => maybeLoadOlder());
    return () => cancelAnimationFrame(raf);
  }, [maybeLoadOlder, messages.length, prependTick, restoreTick, sectionId]);

  // Container size changes without a scroll (sidebar toggled, window resized):
  // re-check so a parked reader is not stranded.
  useEffect(() => {
    const el = listRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => maybeLoadOlder());
    ro.observe(el);
    return () => ro.disconnect();
  }, [maybeLoadOlder, sectionId]);

  const scrollToMessage = useCallback((id: string) => {
    const el = document.getElementById(`msg-${id}`);
    if (el) flashMessageRow(el);
  }, []);

  const openMenu = useCallback(
    (
      e: { clientX: number; clientY: number },
      msg: MessageDto,
      kind: "message" | "profile" = "message"
    ) => {
      setMenu({ x: e.clientX, y: e.clientY, message: msg, kind });
    },
    []
  );

  const profileMenuItems = useCallback(
    (msg: MessageDto): ContextMenuItem[] => {
      if (!developerOptions) return [];
      return [
        {
          id: "copy-profile-image",
          label: "Copy profile image",
          onSelect: () => {
            void copyProfileImage(msg.authorAvatar);
          },
        },
        {
          id: "copy-profile-link",
          label: "Copy link to image",
          onSelect: () => {
            void copyText("Image link", msg.authorAvatar);
          },
        },
        {
          id: "copy-user-id",
          label: "Copy user ID",
          onSelect: () => {
            void copyText("User ID", msg.authorId);
          },
        },
      ];
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [toast, developerOptions]
  );

  const developerMenuItems = useCallback(
    (msg: MessageDto): ContextMenuItem[] => {
      if (!developerOptions) return [];
      const channelId = msg.channelId || "";
      const items: ContextMenuItem[] = [
        {
          id: "goto-discord",
          label: "Go to message on Discord",
          disabled: !channelId || !msg.id,
          onSelect: () => {
            if (!channelId || !msg.id) {
              toast("Missing channel or message id", "error");
              return;
            }
            const url = discordMessageUrl(msg.guildId, channelId, msg.id);
            window.open(url, "_blank", "noopener,noreferrer");
          },
        },
        {
          id: "copy-discord-link",
          label: "Copy Discord link",
          disabled: !channelId || !msg.id,
          onSelect: () => {
            if (!channelId || !msg.id) {
              toast("Missing channel or message id", "error");
              return;
            }
            void copyText(
              "Discord link",
              discordMessageUrl(msg.guildId, channelId, msg.id)
            );
          },
        },
        {
          id: "copy-message-id",
          label: "Copy message ID",
          onSelect: () => {
            void copyText("Message ID", msg.id);
          },
        },
        ...profileMenuItems(msg),
      ];
      return items;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [developerOptions, profileMenuItems, toast]
  );

  const menuItemsFor = useCallback(
    (msg: MessageDto, kind: "message" | "profile"): ContextMenuItem[] => {
      if (kind === "profile") {
        return profileMenuItems(msg);
      }

      const items: ContextMenuItem[] = [...developerMenuItems(msg)];

      if (isEdit) {
        items.push(
          {
            id: "edit-speaker",
            label: "Edit Character",
            onSelect: () => setEditSpeakerMsg(msg),
          },
          {
            id: "separate",
            label: "Separate Character",
            onSelect: () => {
              setSplitOrigin(msg);
              setEditSplitId(null);
              setSplitActive(true);
            },
          }
        );
        if (msg.splitId) {
          items.push(
            {
              id: "edit-char",
              label: "Edit Separated Character",
              onSelect: () => {
                setSplitOrigin(msg);
                setEditSplitId(msg.splitId!);
                setSplitActive(true);
              },
            },
            {
              id: "delete-char",
              label: "Delete Character",
              danger: true,
              onSelect: async () => {
                if (
                  !confirm(
                    "Delete this character (all of its ranges) and restore the original speaker?"
                  )
                )
                  return;
                try {
                  const res = await fetch(withBasePath(`/api/editor/splits/${msg.splitId}`), {
                    method: "DELETE",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ baseSectionVersion: sv }),
                  });
                  const data = await res.json();
                  if (res.status === 409) {
                    toast(COPY.conflict, "error");
                    reload();
                    return;
                  }
                  if (!res.ok) throw new Error(data.error || "Delete failed");
                  toast("Character deleted", "success");
                  reload();
                } catch (err) {
                  toast(
                    err instanceof Error ? err.message : String(err),
                    "error"
                  );
                }
              },
            }
          );
        }
      }

      if (isEdit && isAdmin) {
        items.push(
          {
            id: "admin-hide",
            label: msg.isHidden ? "Unhide message" : "Hide message",
            danger: !msg.isHidden,
            onSelect: async () => {
              try {
                const res = await fetch(withBasePath("/api/editor/messages"), {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    messageId: msg.id,
                    sectionId,
                    hidden: !msg.isHidden,
                    baseSectionVersion: sv,
                  }),
                });
                const data = await res.json();
                if (res.status === 409) {
                  toast(COPY.conflict, "error");
                  reload();
                  return;
                }
                if (!res.ok) throw new Error(data.error || "Failed");
                toast(
                  msg.isHidden
                    ? "Message unhidden"
                    : "Message hidden from non-admins",
                  "success"
                );
                reload();
              } catch (err) {
                toast(err instanceof Error ? err.message : String(err), "error");
              }
            },
          },
          {
            id: "admin-edit",
            label: "Edit message content",
            onSelect: () => {
              setEditContentMsg(msg);
              setEditContentDraft(msg.content);
            },
          }
        );
      }

      return items;
    },
    [
      sv,
      toast,
      reload,
      isEdit,
      isAdmin,
      sectionId,
      profileMenuItems,
      developerMenuItems,
    ]
  );

  const messageHasMenu = developerOptions || isEdit;

  const handleMessageClick = useCallback(
    (msg: MessageDto) => {
      if (!splitActive || !splitOrigin) return;
      if (effectiveMode === "select") {
        setSelectedIds((prev) =>
          toggleSelected(prev, msg, splitOrigin.authorId, (m) =>
            toast(m, "error")
          )
        );
      } else {
        // range mode: first click sets the anchor, second finalizes. Later
        // ranges union onto the selection instead of replacing it.
        if (msg.authorId !== splitOrigin.authorId) {
          toast(COPY.sameUserOnly, "error");
          return;
        }
        if (!rangeAnchorId) {
          rangeBaselineRef.current = new Set(selectedIds);
          setRangeAnchorId(msg.id);
          setSelectedIds(
            unionRangeSelection(
              rangeBaselineRef.current,
              messages,
              msg.id,
              msg.id,
              splitOrigin.authorId
            )
          );
        } else {
          commitRange(msg);
        }
      }
    },
    [
      splitActive,
      splitOrigin,
      effectiveMode,
      rangeAnchorId,
      selectedIds,
      messages,
      toast,
      commitRange,
    ]
  );

  const handleMessageHover = useCallback(
    (msg: MessageDto) => {
      if (!splitActive || effectiveMode !== "hover" || !rangeAnchorId || !splitOrigin)
        return;
      setSelectedIds(
        unionRangeSelection(
          rangeBaselineRef.current,
          messages,
          rangeAnchorId,
          msg.id,
          splitOrigin.authorId
        )
      );
    },
    [splitActive, effectiveMode, rangeAnchorId, splitOrigin, messages]
  );

  if (messages.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center text-[var(--discord-muted)]">
        No messages in this section yet.
      </div>
    );
  }

  return (
    <>
    <div
      ref={listRef}
      data-scroll-container
      className="flex-1 overflow-y-auto px-2 sm:px-4 pt-0 pb-3 sm:pb-4 archive-message-list"
    >
      {/* Top edge of the loaded window: scrolling up pages back through the
          session until its first message is on screen. Zero height — the gap
          under the header is one message group, not a strip of empty chrome —
          and the indicator floats over the content instead of reserving room
          (it is only visible to a reader already at the top of the window). */}
      <div ref={topSentinelRef} data-top-sentinel className="relative h-0">
        {loadingOlder && (
          <div className="absolute top-1 left-1/2 -translate-x-1/2 z-10 flex items-center gap-2 px-2 py-0.5 rounded-full bg-[var(--discord-sidebar)] border border-black/20 shadow-md text-xs text-[var(--discord-muted)] whitespace-nowrap">
            <span className="inline-block w-3 h-3 border-2 border-[var(--discord-muted)] border-t-transparent rounded-full animate-spin" />
            Loading older messages…
          </div>
        )}
      </div>
      {messages.map((msg, idx) => {
        const prev = messages[idx - 1];
        const prevKey = prev?.effectiveAuthorKey ?? (prev ? `user:${prev.authorId}` : null);
        const msgKey = msg.effectiveAuthorKey ?? `user:${msg.authorId}`;
        const showHeader =
          !prev ||
          prevKey !== msgKey ||
          new Date(msg.createdAt).getTime() - new Date(prev.createdAt).getTime() >
            7 * 60 * 1000 ||
          Boolean(msg.replyToId) ||
          Boolean(msg.interaction ?? interactionInfo(msg.raw));

        const showChannelDivider =
          Boolean(msg.channelName) &&
          (!prev ||
            prev.channelId !== msg.channelId ||
            prev.channelName !== msg.channelName);

        const mdOpts: DiscordMarkdownOptions = {
          emojiUrls: msg.emojiUrls,
          userNames: msg.mentionNames.users,
          roleNames: msg.mentionNames.roles,
          channelNames: msg.mentionNames.channels,
          showLanguageLabels: Boolean(settings.showCodeLanguageLabels),
        };

        const embeds = embedsFromRaw(msg.raw);
        const stickers = stickersFromRaw(msg.raw);
        const snaps = messageSnapshots(msg.raw);
        const isForward =
          snaps.length > 0 || (msg.flags & MESSAGE_FLAG_HAS_SNAPSHOT) !== 0;
        const interaction = msg.interaction ?? interactionInfo(msg.raw);
        const isCommand =
          msg.type === MESSAGE_TYPE_CHAT_INPUT_COMMAND ||
          msg.type === MESSAGE_TYPE_CONTEXT_MENU_COMMAND ||
          Boolean(interaction);

        const attUrls = new Set(msg.attachments.map((a) => a.url));
        for (const a of msg.attachments) {
          if (a.discordUrl) attUrls.add(a.discordUrl);
        }
        // Also skip embed images that match attachment CDN paths
        const skipImageUrls = new Set(attUrls);

        const imageAtts = msg.attachments.filter((a) => a.isImage);
        const videoAtts = msg.attachments.filter(
          (a) => !a.isImage && isVideoAttachment(a.contentType, a.filename)
        );
        const fileAtts = msg.attachments.filter(
          (a) =>
            !a.isImage && !isVideoAttachment(a.contentType, a.filename)
        );

        const isSelected = selectedIds.has(msg.id);

        return (
          <div key={msg.id}>
          {showChannelDivider && (
            <div
              className="flex items-center gap-2 my-3 px-1 text-xs text-[var(--discord-muted)]"
              role="separator"
              aria-label={`Channel ${msg.channelName}`}
            >
              <div className="flex-1 h-px bg-[var(--discord-muted)]/25" />
              <span className="font-semibold tracking-wide uppercase opacity-80">
                #{msg.channelName}
              </span>
              <div className="flex-1 h-px bg-[var(--discord-muted)]/25" />
            </div>
          )}
          <div
            id={`msg-${msg.id}`}
            data-section-id={sectionId}
            className={cn(
              "group relative flex gap-2.5 sm:gap-4 py-0.5 px-1.5 sm:px-2 -mx-1.5 sm:-mx-2 rounded hover:bg-[var(--discord-message-hover)] transition-shadow",
              showHeader ? "mt-4 msg-group-start" : "",
              isSelected &&
                "bg-[rgba(88,101,242,0.25)] ring-1 ring-[var(--discord-accent)]",
              msg.isHidden && isAdmin && "opacity-60 outline outline-1 outline-amber-500/40"
            )}
            onContextMenu={
              messageHasMenu
                ? (e) => {
                    e.preventDefault();
                    openMenu(e, msg, "message");
                  }
                : undefined
            }
            onClick={
              splitActive
                ? () => handleMessageClick(msg)
                : undefined
            }
            onMouseEnter={
              splitActive && effectiveMode === "hover"
                ? () => handleMessageHover(msg)
                : undefined
            }
            onTouchStart={
              messageHasMenu
                ? (e) => {
                    const t = e.touches[0];
                    if (!t) return;
                    longPressTimer.current = window.setTimeout(() => {
                      openMenu(
                        { clientX: t.clientX, clientY: t.clientY },
                        msg,
                        "message"
                      );
                    }, 500);
                  }
                : undefined
            }
            onTouchEnd={
              messageHasMenu
                ? () => {
                    if (longPressTimer.current)
                      window.clearTimeout(longPressTimer.current);
                  }
                : undefined
            }
            onTouchMove={
              messageHasMenu
                ? () => {
                    if (longPressTimer.current)
                      window.clearTimeout(longPressTimer.current);
                  }
                : undefined
            }
          >
            {showHeader ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={msg.authorAvatar}
                alt=""
                className="w-8 h-8 sm:w-10 sm:h-10 rounded-full flex-shrink-0 mt-0.5 object-cover cursor-default"
                onError={(e) => {
                  // Safety net: any URL that 404s (e.g. dead Discord CDN hash)
                  // falls back to Discord's always-available default avatar.
                  const img = e.currentTarget;
                  if (
                    img.src.includes("cdn.discordapp.com/embed/avatars/")
                  ) {
                    return;
                  }
                  img.src = `https://cdn.discordapp.com/embed/avatars/${Number(
                    BigInt(msg.authorId) % BigInt(5)
                  )}.png`;
                }}
                onContextMenu={
                  developerOptions
                    ? (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        openMenu(e, msg, "profile");
                      }
                    : undefined
                }
              />
            ) : (
              <div className="w-8 sm:w-10 flex-shrink-0 flex justify-center pt-0.5">
                <span className="text-[10px] text-[var(--discord-muted)] opacity-0 group-hover:opacity-100 leading-5 whitespace-nowrap">
                  {new Date(msg.createdAt).toLocaleTimeString(undefined, {
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </span>
              </div>
            )}

            <div className="min-w-0 flex-1">
              {msg.replyTo && (
                <button
                  type="button"
                  className="discord-reply-bar"
                  onClick={() => scrollToMessage(msg.replyTo!.id)}
                >
                  <span className="text-[var(--discord-muted)] opacity-70">↳</span>
                  <span className="discord-reply-author">{msg.replyTo.authorName}</span>
                  <span className="discord-reply-snippet">
                    {stripMdLite(msg.replyTo.content, msg.mentionNames) || "Attachment"}
                  </span>
                </button>
              )}

              {isCommand && interaction && (
                <div className="discord-interaction-line">
                  <strong>{interaction.userName}</strong>
                  {" used "}
                  <span className="discord-interaction-cmd">{interaction.command}</span>
                </div>
              )}

              {showHeader && (
                <div className="flex items-baseline gap-2 mb-0.5 min-w-0">
                  <span
                    className="font-medium text-heading truncate min-w-0 cursor-default"
                    onContextMenu={
                      developerOptions
                        ? (e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            openMenu(e, msg, "profile");
                          }
                        : undefined
                    }
                  >
                    {msg.authorName}
                    {msg.authorBot && (
                      <span className="ml-1 text-[10px] font-semibold uppercase bg-[var(--discord-accent)] text-white px-1 py-0.5 rounded align-middle">
                        Bot
                      </span>
                    )}
                  </span>
                  {msg.isHidden && isAdmin && (
                    <span className="text-[10px] uppercase tracking-wide text-amber-400 flex-shrink-0">
                      Hidden
                    </span>
                  )}
                  <span className="text-xs text-[var(--discord-muted)] whitespace-nowrap flex-shrink-0">
                    {formatDiscordTimestamp(msg.createdAt)}
                  </span>
                </div>
              )}

              {msg.content && (
                <Content
                  content={
                    embeds.some(isGifProviderEmbed)
                      ? stripGifProviderUrls(msg.content)
                      : msg.content
                  }
                  mdOpts={mdOpts}
                />
              )}

              {imageAtts.length > 0 && (
                <div className="mt-1 grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {imageAtts.map((att) => (
                    <button
                      key={att.id}
                      type="button"
                      data-track="attachment-open"
                      className="block w-full min-w-0 text-left p-0 border-0 bg-transparent cursor-zoom-in"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setInspectImage({
                          src: att.url,
                          filename: att.filename,
                          createdAt: msg.createdAt,
                          width: att.width,
                          height: att.height,
                          size: att.size,
                        });
                      }}
                    >
                      <LazyImage
                        src={att.url}
                        alt={att.filename}
                        width={att.width}
                        height={att.height}
                        isSpoiler={att.isSpoiler}
                        maxHeight={320}
                      />
                    </button>
                  ))}
                </div>
              )}

              {videoAtts.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-2">
                  {videoAtts.map((att) => (
                    <video
                      key={att.id}
                      src={att.url}
                      controls
                      playsInline
                      preload="metadata"
                      className="discord-inline-video"
                      width={att.width ?? undefined}
                      height={att.height ?? undefined}
                    >
                      <a href={att.url} target="_blank" rel="noopener noreferrer">
                        {att.filename}
                      </a>
                    </video>
                  ))}
                </div>
              )}

              {fileAtts.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-2">
                  {fileAtts.map((att) => (
                    <a
                      key={att.id}
                      href={att.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-2 bg-[#2b2d31] border border-[#1e1f22] rounded px-3 py-2 text-sm hover:bg-[#35373c]"
                    >
                      <span className="text-2xl">📄</span>
                      <div>
                        <div className="text-[#00a8fc] truncate max-w-[min(200px,50vw)] sm:max-w-[200px]">
                          {att.filename}
                        </div>
                        <div className="text-xs text-[var(--discord-muted)]">
                          {att.contentType || "file"}
                        </div>
                      </div>
                    </a>
                  ))}
                </div>
              )}

              {/* Tenor / Giphy / Klipy → full GIF/media like an attachment, not embed chrome */}
              {embeds.some(isGifProviderEmbed) && (
                <div className="mt-1 flex flex-wrap gap-2">
                  {embeds.map((embed, i) => {
                    if (!isGifProviderEmbed(embed)) return null;
                    const media = getGifMediaFromEmbed(embed);
                    if (media && skipImageUrls.has(media.src)) return null;
                    return (
                      <GifEmbedMedia
                        key={`gif-${i}`}
                        embed={embed}
                        createdAt={msg.createdAt}
                        onInspect={setInspectImage}
                      />
                    );
                  })}
                </div>
              )}

              {embeds.some((e) => !isGifProviderEmbed(e)) && (
                <div className="mt-1 flex flex-col gap-1">
                  {embeds.map((embed, i) =>
                    isGifProviderEmbed(embed) ? null : (
                      <EmbedCard
                        key={i}
                        embed={embed}
                        mdOpts={mdOpts}
                        skipImageUrls={skipImageUrls}
                      />
                    )
                  )}
                </div>
              )}

              {isForward &&
                snaps.map((snap, i) => (
                  <div key={i} className="discord-forward">
                    <div className="discord-forward-label">Forwarded</div>
                    <div className="flex items-baseline gap-2 mb-0.5">
                      <span className="font-medium text-heading text-sm">
                        {snap.authorName}
                      </span>
                    </div>
                    {snap.content && <Content content={snap.content} mdOpts={mdOpts} />}
                    {snap.attachments
                      ?.filter((a) => (a.contentType || "").startsWith("image/"))
                      .map((a) => (
                        <LazyImage
                          key={a.id}
                          src={a.url}
                          alt={a.name || "image"}
                          width={a.width}
                          height={a.height}
                          isSpoiler={a.spoiler}
                          href={a.url}
                          maxHeight={240}
                        />
                      ))}
                    {snap.attachments
                      ?.filter(
                        (a) =>
                          !(a.contentType || "").startsWith("image/") &&
                          isVideoAttachment(a.contentType, a.name)
                      )
                      .map((a) => (
                        <video
                          key={a.id}
                          src={a.url}
                          controls
                          playsInline
                          preload="metadata"
                          className="discord-inline-video"
                          width={a.width ?? undefined}
                          height={a.height ?? undefined}
                        >
                          <a href={a.url} target="_blank" rel="noopener noreferrer">
                            {a.name || "video"}
                          </a>
                        </video>
                      ))}
                    {snap.embeds?.map((e, j) => {
                      if (isGifProviderEmbed(e)) {
                        const media = getGifMediaFromEmbed(e);
                        if (!media) return null;
                        if (media.kind === "video") {
                          return (
                            <video
                              key={j}
                              src={media.src}
                              autoPlay
                              loop
                              muted
                              playsInline
                              className="rounded max-h-60 max-w-full sm:max-w-md object-contain mt-1"
                            />
                          );
                        }
                        return (
                          <LazyImage
                            key={j}
                            src={media.src}
                            alt={e.provider?.name || "GIF"}
                            width={media.width}
                            height={media.height}
                            href={e.url || media.src}
                            maxHeight={240}
                          />
                        );
                      }
                      return <EmbedCard key={j} embed={e} mdOpts={mdOpts} />;
                    })}
                  </div>
                ))}

              {stickers.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-2">
                  {stickers.map((s) => (
                    <LazyImage
                      key={s.id}
                      src={s.url}
                      alt={s.name}
                      width={160}
                      height={160}
                      maxHeight={160}
                    />
                  ))}
                </div>
              )}
            </div>

            {!splitActive && messageHasMenu && (
              <button
                type="button"
                aria-label="Message actions"
                className="absolute right-1 top-0.5 p-1 rounded opacity-0 group-hover:opacity-100 focus:opacity-100 bg-[var(--discord-sidebar)] border border-black/30 text-[var(--discord-muted)] hover:text-heading"
                onClick={(e) => {
                  e.stopPropagation();
                  const el = e.currentTarget;
                  if (!(el instanceof HTMLElement)) return;
                  const rect = el.getBoundingClientRect();
                  openMenu(
                    { clientX: rect.left, clientY: rect.bottom },
                    msg,
                    "message"
                  );
                }}
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>
            )}
          </div>
          </div>
        );
      })}

      <div ref={sentinelRef} className="h-8 flex items-center justify-center py-4">
        {loading && (
          <div className="flex items-center gap-2 text-sm text-[var(--discord-muted)]">
            <span className="inline-block w-4 h-4 border-2 border-[var(--discord-muted)] border-t-transparent rounded-full animate-spin" />
            Loading more…
          </div>
        )}
        {!hasMore && messages.length > 0 && (
          <span className="text-xs text-[var(--discord-muted)] opacity-60">
            End of section
          </span>
        )}
      </div>
    </div>

    {menu &&
      menuItemsFor(menu.message, menu.kind).length > 0 && (
        <MessageContextMenu
          x={menu.x}
          y={menu.y}
          items={menuItemsFor(menu.message, menu.kind)}
          onClose={() => setMenu(null)}
        />
      )}

    <ImageInspect image={inspectImage} onClose={() => setInspectImage(null)} />

    {editContentMsg && isAdmin && (
      <div
        className="fixed inset-0 z-[85] flex items-center justify-center bg-black/60 p-4"
        role="dialog"
        aria-modal="true"
        aria-label="Edit message content"
        onClick={(e) => {
          if (e.target === e.currentTarget) setEditContentMsg(null);
        }}
      >
        <div className="w-full max-w-lg rounded-xl bg-[var(--discord-sidebar)] border border-black/30 shadow-2xl p-4 space-y-3">
          <h3 className="text-heading font-semibold text-sm">Edit message content</h3>
          <p className="text-xs text-[var(--discord-muted)]">
            Overlay edit — archive source is unchanged. Visible to everyone; hidden
            messages stay admin-only.
          </p>
          <textarea
            value={editContentDraft}
            onChange={(e) => setEditContentDraft(e.target.value)}
            rows={8}
            className="w-full rounded-md bg-[var(--discord-channel)] border border-black/30 text-sm text-heading p-3 focus:outline-none focus:border-[var(--discord-accent)]"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="text-sm px-3 py-1.5 rounded text-[var(--discord-muted)] hover:text-heading"
              onClick={() => setEditContentMsg(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="text-sm px-3 py-1.5 rounded bg-[var(--discord-accent)] text-white"
              onClick={async () => {
                try {
                  const res = await fetch(withBasePath("/api/editor/messages"), {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      messageId: editContentMsg.id,
                      sectionId,
                      content: editContentDraft,
                      hidden: editContentMsg.isHidden ?? false,
                      baseSectionVersion: sv,
                    }),
                  });
                  const data = await res.json();
                  if (res.status === 409) {
                    toast(COPY.conflict, "error");
                    reload();
                    return;
                  }
                  if (!res.ok) throw new Error(data.error || "Save failed");
                  toast("Message content updated", "success");
                  setEditContentMsg(null);
                  reload();
                } catch (err) {
                  toast(err instanceof Error ? err.message : String(err), "error");
                }
              }}
            >
              Save
            </button>
          </div>
        </div>
      </div>
    )}

    {isEdit && (
      <EditSpeakerModal
        open={!!editSpeakerMsg}
        message={editSpeakerMsg}
        sectionId={sectionId}
        sectionVersion={sv}
        globalVersion={gv}
        chapterId={chapterId}
        chapterName={chapterName}
        chapterSectionCount={chapterSectionCount}
        chapterVersion={chapterVersion}
        onClose={() => setEditSpeakerMsg(null)}
        onSaved={reload}
      />
    )}

    {isEdit && (
      <SeparateCharacterFlow
        active={splitActive}
        originMessage={splitOrigin}
        messages={messages}
        sectionId={sectionId}
        sectionVersion={sv}
        editSplitId={editSplitId}
        onCancel={() => {
          setSplitActive(false);
          setSplitOrigin(null);
          setEditSplitId(null);
          setSelectedIds(new Set());
          setRangeAnchorId(null);
          rangeBaselineRef.current = new Set();
          setShiftHeld(false);
        }}
        onSaved={() => {
          setSplitActive(false);
          setSplitOrigin(null);
          setEditSplitId(null);
          setSelectedIds(new Set());
          setRangeAnchorId(null);
          rangeBaselineRef.current = new Set();
          setShiftHeld(false);
          reload();
        }}
        selectedIds={selectedIds}
        onSelectedIdsChange={setSelectedIds}
        selectMode={selectMode}
        onSelectModeChange={setSelectMode}
        rangeAnchorId={rangeAnchorId}
        onRangeAnchorChange={setRangeAnchorId}
        onStepChange={setSplitStep}
        onClearSelection={clearSelection}
        shiftRangeActive={shiftRangeActive}
      />
    )}
    </>
  );
}
