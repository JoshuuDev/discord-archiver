"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Search, Users } from "lucide-react";
import { clearSharedSectionScroll } from "@/lib/scrollPosition";
import type { SectionSpeaker } from "@/lib/sectionSpeakers";

export interface SectionNavLink {
  id: string;
  name: string;
}

export interface SectionIntroProps {
  sectionId: string;
  sectionName: string;
  chapterName: string | null;
  /** 1-based position of the section inside its chapter. */
  partIndex: number | null;
  partCount: number | null;
  messageCount: number;
  firstAt: string | null;
  lastAt: string | null;
  speakers: SectionSpeaker[];
  prev: SectionNavLink | null;
  next: SectionNavLink | null;
}

/** How many faces the stack shows before folding the rest into "+N". */
const STACK_MAX = 8;
/** Above this many speakers the menu grows a filter box. */
const FILTER_FROM = 8;

function fmtDate(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function Avatar({ src, size, ring }: { src: string; size: number; ring?: boolean }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      className={
        "rounded-full object-cover flex-shrink-0" +
        (ring ? " ring-[3px] ring-[var(--discord-bg)]" : "")
      }
      style={{ width: size, height: size }}
      onError={(e) => {
        const img = e.currentTarget;
        if (!img.src.includes("cdn.discordapp.com/embed/avatars/")) {
          img.src = "https://cdn.discordapp.com/embed/avatars/0.png";
        }
      }}
    />
  );
}

/**
 * The opening of a section: its title, where it sits in the chapter, who
 * speaks in it, and the way to the neighbouring sections. The face stack opens
 * a menu of every speaker in the section; picking one jumps to the first
 * message they wrote here.
 */
export function SectionIntro(props: SectionIntroProps) {
  const { sectionId, speakers } = props;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const filterRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return speakers;
    return speakers.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.playedBy ?? "").toLowerCase().includes(q)
    );
  }, [speakers, filter]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (e.target instanceof Node && wrapRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    const t = window.setTimeout(() => {
      if (filterRef.current) filterRef.current.focus();
      else listRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    }, 0);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      window.clearTimeout(t);
    };
  }, [open]);

  const jumpTo = (s: SectionSpeaker) => {
    setOpen(false);
    router.push(`/section/${sectionId}#msg-${s.firstMessageId}`);
  };

  const onListKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = [
      ...(listRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? []),
    ];
    if (items.length === 0) return;
    e.preventDefault();
    const i = items.findIndex((b) => b === document.activeElement);
    const next =
      e.key === "ArrowDown"
        ? items[Math.min(items.length - 1, i + 1)]
        : i <= 0
          ? filterRef.current ?? items[0]
          : items[i - 1];
    next?.focus();
  };

  const stack = speakers.slice(0, STACK_MAX);
  const extra = speakers.length - stack.length;
  const place =
    props.chapterName && props.partIndex && props.partCount
      ? `${props.chapterName}, part ${props.partIndex} of ${props.partCount}. `
      : props.chapterName
        ? `${props.chapterName}. `
        : "";
  const range =
    props.firstAt && props.lastAt
      ? fmtDate(props.firstAt) === fmtDate(props.lastAt)
        ? ` on ${fmtDate(props.firstAt)}`
        : ` from ${fmtDate(props.firstAt)} to ${fmtDate(props.lastAt)}`
      : "";

  return (
    <section
      aria-label="About this section"
      className="pt-8 sm:pt-10 pb-5 mb-2 px-1 sm:pl-[3.5rem] border-b border-[var(--discord-line)]"
    >
      <h2 className="text-heading text-2xl sm:text-[2rem] leading-tight font-bold tracking-[-0.015em] [text-wrap:balance]">
        {props.sectionName}
      </h2>
      <p className="mt-2 text-sm sm:text-[15px] text-[var(--discord-muted)] max-w-[68ch]">
        {place}
        {props.messageCount.toLocaleString()}{" "}
        {props.messageCount === 1 ? "message" : "messages"}
        {range}.
      </p>

      {speakers.length > 0 && (
        <div ref={wrapRef} className="relative mt-4">
          <button
            ref={buttonRef}
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-haspopup="dialog"
            className="chrome-focus group inline-flex items-center gap-3 rounded-full py-1 pl-1 pr-3 -ml-1 hover:bg-[var(--discord-hover)] transition-colors"
          >
            <span className="flex items-center">
              {stack.map((s, i) => (
                <span key={s.key} className={i === 0 ? "" : "-ml-2.5"}>
                  <Avatar src={s.avatar} size={28} ring />
                </span>
              ))}
              {extra > 0 && (
                <span className="-ml-2.5 h-7 min-w-7 px-1.5 rounded-full grid place-items-center text-xs font-semibold bg-[var(--discord-raise)] text-[var(--discord-text)] ring-[3px] ring-[var(--discord-bg)]">
                  +{extra}
                </span>
              )}
            </span>
            <span className="text-sm text-[var(--discord-muted)] group-hover:text-[var(--discord-text)]">
              {speakers.length} {speakers.length === 1 ? "speaker" : "speakers"}
            </span>
          </button>

          {open && (
            <div
              role="dialog"
              aria-label="Speakers in this section"
              className="absolute left-0 top-full mt-2 z-30 w-[min(22rem,calc(100vw-2rem))] rounded-xl border border-[var(--discord-line)] bg-[var(--discord-raise)] shadow-[0_12px_40px_rgba(0,0,0,0.3)] overflow-hidden"
              onKeyDown={onListKey}
            >
              <div className="flex items-center gap-2 px-3 py-2.5 border-b border-[var(--discord-line)]">
                <Users className="w-4 h-4 text-[var(--discord-muted)]" aria-hidden />
                <span className="text-sm font-semibold text-heading flex-1">
                  Speakers in this section
                </span>
                <span className="text-xs text-[var(--discord-muted)]">
                  by messages
                </span>
              </div>
              {speakers.length > FILTER_FROM && (
                <label className="flex items-center gap-2 px-3 py-2 border-b border-[var(--discord-line)]">
                  <Search className="w-4 h-4 text-[var(--discord-muted)]" aria-hidden />
                  <span className="sr-only">Filter speakers</span>
                  <input
                    ref={filterRef}
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    placeholder="Filter by name"
                    className="flex-1 bg-transparent text-base sm:text-sm outline-none text-heading"
                  />
                </label>
              )}
              <ul ref={listRef} className="max-h-[min(22rem,60vh)] overflow-y-auto p-1.5">
                {shown.map((s) => (
                  <li key={s.key}>
                    <button
                      type="button"
                      onClick={() => jumpTo(s)}
                      className="chrome-focus w-full flex items-center gap-3 px-2 py-1.5 rounded-lg text-left hover:bg-[var(--discord-hover)] focus:bg-[var(--discord-hover)]"
                      title={`Jump to ${s.name}'s first message here`}
                    >
                      <Avatar src={s.avatar} size={32} />
                      <span className="flex-1 min-w-0">
                        <span className="block truncate text-sm font-medium text-heading">
                          {s.name}
                        </span>
                        {s.playedBy && (
                          <span className="block truncate text-xs text-[var(--discord-muted)]">
                            Played by {s.playedBy}
                          </span>
                        )}
                      </span>
                      <span className="text-xs tabular-nums text-[var(--discord-muted)] whitespace-nowrap">
                        {s.messageCount.toLocaleString()}
                      </span>
                    </button>
                  </li>
                ))}
                {shown.length === 0 && (
                  <li className="px-3 py-6 text-center text-sm text-[var(--discord-muted)]">
                    Nobody called “{filter}” speaks here.
                  </li>
                )}
              </ul>
              <p className="px-3 py-2 border-t border-[var(--discord-line)] text-xs text-[var(--discord-muted)]">
                Pick a speaker to jump to their first message.
              </p>
            </div>
          )}
        </div>
      )}

      {(props.prev || props.next) && (
        <nav aria-label="Neighbouring sections" className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {props.prev && (
            <Link
              href={`/section/${props.prev.id}`}
              onClick={() => clearSharedSectionScroll(props.prev!.id)}
              className="chrome-focus inline-flex items-center gap-1 rounded text-accent hover:underline"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden />
              Previous: {props.prev.name}
            </Link>
          )}
          {props.next && (
            <Link
              href={`/section/${props.next.id}`}
              onClick={() => clearSharedSectionScroll(props.next!.id)}
              className="chrome-focus inline-flex items-center gap-1 rounded text-accent hover:underline"
            >
              Skip to next: {props.next.name}
              <ArrowRight className="w-3.5 h-3.5" aria-hidden />
            </Link>
          )}
        </nav>
      )}
    </section>
  );
}

/** The card at the end of a section that leads into the next one. */
export function SectionOutro({ next, nextChapterName }: { next: SectionNavLink | null; nextChapterName?: string | null }) {
  if (!next) {
    return (
      <p className="text-center text-xs text-[var(--discord-muted)] py-6">
        End of the archive
      </p>
    );
  }
  return (
    <Link
      href={`/section/${next.id}`}
      onClick={() => clearSharedSectionScroll(next.id)}
      title="Alt + Down arrow"
      className="chrome-focus mt-6 mb-2 sm:ml-[3.5rem] flex items-center gap-4 rounded-xl border border-[var(--discord-line)] bg-[var(--discord-raise)] px-4 py-3.5 hover:border-[color-mix(in_srgb,var(--discord-accent)_50%,transparent)] transition-colors"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-xs text-[var(--discord-muted)]">
          Up next{nextChapterName ? ` in ${nextChapterName}` : ""}
        </span>
        <span className="block truncate text-base font-semibold text-heading">
          {next.name}
        </span>
      </span>
      <ArrowRight className="w-5 h-5 text-accent flex-shrink-0" aria-hidden />
    </Link>
  );
}
