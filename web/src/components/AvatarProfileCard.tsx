"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

export interface AvatarCardSize {
  width: number | null;
  height: number | null;
}

interface Props {
  /** The avatar the card is attached to. Re-anchors if it changes. */
  anchor: HTMLElement | null;
  src: string;
  name: string;
  /** "played by player1", when a character is speaking. */
  subtitle?: string | null;
  /** "Reader" / "Custom character" — only passed when developer options are on. */
  tag?: string | null;
  note?: string | null;
  /** The picture inside the card was clicked; carries its real pixel size. */
  onInspect: (size: AvatarCardSize) => void;
  onClose: () => void;
}

/**
 * The anchored profile card: who is speaking, nothing about the image.
 *
 * Rendered through a portal because it opens from inside the editor, where the
 * Settings modal already owns a stacking context and would otherwise clip it.
 */
export function AvatarProfileCard({
  anchor,
  src,
  name,
  subtitle,
  tag,
  note,
  onInspect,
  onClose,
}: Props) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const pictureRef = useRef<HTMLButtonElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  // Beside the avatar when there is room, flipped to the other side when not,
  // and never off-screen.
  const place = useCallback(() => {
    const el = cardRef.current;
    if (!el || !anchor) return;
    const r = anchor.getBoundingClientRect();
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const gap = 12;
    let left = r.right + gap;
    if (left + w > window.innerWidth - 12) {
      left = Math.max(12, r.left - w - gap);
    }
    const top = Math.min(
      Math.max(12, r.top - 40),
      Math.max(12, window.innerHeight - h - 12)
    );
    setPos({ left, top });
  }, [anchor]);

  useLayoutEffect(() => {
    place();
  }, [place]);

  useEffect(() => {
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [place]);

  useEffect(() => {
    // The avatar that opened the card is not "outside" it: clicking it again
    // toggles, and the parent decides that.
    const onDown = (e: MouseEvent) => {
      const el = cardRef.current;
      if (!el) return;
      const target = e.target as Node;
      if (el.contains(target)) return;
      if (anchor && anchor.contains(target)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [anchor, onClose]);

  useEffect(() => {
    pictureRef.current?.focus();
  }, []);

  const inspect = () => {
    const img = pictureRef.current?.querySelector("img");
    onInspect({
      width: img?.naturalWidth || null,
      height: img?.naturalHeight || null,
    });
  };

  return createPortal(
    <div
      ref={cardRef}
      role="dialog"
      aria-label={`${name} — profile picture`}
      className="fixed z-[95] w-[300px] overflow-hidden rounded-lg border border-black/50 bg-[#232428] shadow-[0_14px_40px_rgba(0,0,0,0.55)]"
      style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: 0 }}
    >
      <div
        className="h-14"
        style={{
          background:
            "linear-gradient(120deg, color-mix(in srgb, var(--discord-accent) 85%, black), color-mix(in srgb, var(--discord-accent) 30%, black))",
        }}
      />
      <div className="-mt-9 flex items-end gap-3 px-3.5">
        <button
          ref={pictureRef}
          type="button"
          onClick={inspect}
          aria-label={`Inspect ${name}'s picture`}
          className="chrome-focus h-20 w-20 shrink-0 cursor-zoom-in overflow-hidden rounded-full border-[5px] border-[#232428] bg-[#232428]"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt="" className="h-full w-full object-cover" />
        </button>
        {tag ? (
          <span
            className={
              tag === "Custom character"
                ? "mb-1.5 shrink-0 rounded border border-[#3ba55d]/40 bg-[#3ba55d]/20 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#9be3b4]"
                : "mb-1.5 shrink-0 rounded border border-[var(--discord-accent)]/40 bg-[var(--discord-accent)]/20 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#b8bdf7]"
            }
          >
            {tag}
          </span>
        ) : null}
      </div>
      <div className="px-3.5 pb-3.5 pt-2.5">
        <div className="text-base font-semibold text-heading">{name}</div>
        {subtitle ? (
          <div className="mt-0.5 text-xs text-[var(--discord-muted)]">
            {subtitle}
          </div>
        ) : null}
        {note ? (
          <>
            <div className="my-2.5 h-px bg-black/35" />
            <div className="text-[10px] font-bold uppercase tracking-wide text-[var(--discord-muted)]">
              Note
            </div>
            <div className="mt-1 text-[13px] leading-snug text-[var(--discord-text)]">
              {note}
            </div>
          </>
        ) : null}
        <div className="mt-3 text-[11px] leading-snug text-[var(--discord-muted)]">
          Click the picture to inspect
        </div>
      </div>
    </div>,
    document.body
  );
}
