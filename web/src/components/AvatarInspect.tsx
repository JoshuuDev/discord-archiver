"use client";

import { useEffect, useRef } from "react";

export interface AvatarInspectInfo {
  /** The picture being inspected — the original object the reader paints. */
  src: string;
  /** Who it belongs to: a character name or a preset name. */
  name: string;
  /** "played by player1" / "Your preset", when there is one. */
  subtitle?: string | null;
  /**
   * The picture's real pixel size, measured from the `<img>` that was clicked.
   * Null when it could not be read (the fallback avatar still renders).
   */
  width?: number | null;
  height?: number | null;
}

interface Props {
  avatar: AvatarInspectInfo | null;
  onClose: () => void;
}

/** Largest the picture is painted; small sources are never upscaled past it. */
const MAX_FRAME_PX = 380;
/** Below this the circle reads as a mistake rather than a picture. */
const MIN_FRAME_PX = 96;

/**
 * Full-size avatar inspect — the picture, its owner, and its resolution.
 *
 * Deliberately its own overlay rather than a mode of `ImageInspect`: that one
 * shows attachment metadata (filename, size, created) and must keep behaving
 * exactly as it does for message attachments.
 */
export function AvatarInspect({ avatar, onClose }: Props) {
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!avatar) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    closeRef.current?.focus();
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", onKey);
    };
  }, [avatar, onClose]);

  if (!avatar) return null;

  const natural = Math.max(avatar.width ?? 0, avatar.height ?? 0);
  const frame = natural
    ? Math.min(MAX_FRAME_PX, Math.max(MIN_FRAME_PX, natural))
    : MAX_FRAME_PX;
  const resolution =
    avatar.width && avatar.height
      ? `${avatar.width} px by ${avatar.height} px`
      : null;

  return (
    <div
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-black/85 p-6"
      role="dialog"
      aria-modal="true"
      aria-label={`${avatar.name} — picture`}
      onClick={onClose}
    >
      <div
        className="flex flex-col items-center"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="overflow-hidden rounded-full bg-[var(--discord-channel)] shadow-[0_26px_70px_rgba(0,0,0,0.62),0_0_0_1px_rgba(255,255,255,0.13)]"
          style={{ width: frame, height: frame }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={avatar.src}
            alt={avatar.name}
            className="h-full w-full object-cover"
          />
        </div>
        <div className="mt-4 text-center">
          <div className="text-xl font-semibold text-heading">{avatar.name}</div>
          {avatar.subtitle ? (
            <div className="mt-1 text-sm text-[var(--discord-muted)]">
              {avatar.subtitle}
            </div>
          ) : null}
          {resolution ? (
            <div className="mt-2 text-xs text-white/45">{resolution}</div>
          ) : null}
        </div>
        <div className="mt-4 text-[11px] uppercase tracking-wider text-white/30">
          Esc or click outside to close
        </div>
      </div>
      <button
        ref={closeRef}
        type="button"
        onClick={onClose}
        aria-label="Close picture"
        className="chrome-focus absolute right-6 top-5 flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-xl leading-none text-heading hover:bg-white/20"
      >
        ×
      </button>
    </div>
  );
}
