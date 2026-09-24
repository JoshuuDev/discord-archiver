"use client";

import { useEffect } from "react";

export type InspectImageInfo = {
  /** The original object. */
  src: string;
  filename: string;
  createdAt?: string | Date | null;
  width?: number | null;
  height?: number | null;
  size?: number | null;
  /**
   * Looping copy of an animated image, when the archive has one. The lightbox
   * prefers it (a 60 MB GIF is unplayable) while `src` stays the full-size
   * original the "Original file" link opens.
   */
  videoSrc?: string | null;
};

function formatBytes(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n) || n < 0) return "Unknown size";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(d: string | Date | null | undefined): string {
  if (!d) return "Unknown date";
  const dt = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dt.getTime())) return "Unknown date";
  return dt.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

interface Props {
  image: InspectImageInfo | null;
  onClose: () => void;
}

/** Discord-like image lightbox: enlarge, dismiss outside, show metadata. */
export function ImageInspect({ image, onClose }: Props) {
  useEffect(() => {
    if (!image) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", onKey);
    };
  }, [image, onClose]);

  if (!image) return null;

  const res =
    image.width && image.height
      ? `${image.width} × ${image.height}`
      : "Unknown resolution";

  return (
    <div
      className="fixed inset-0 z-[90] flex flex-col items-center justify-center bg-black/80 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Image preview"
      onClick={onClose}
    >
      <div
        className="flex flex-col items-center max-w-[min(96vw,1200px)] max-h-[min(92dvh,900px)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {image.videoSrc ? (
          <video
            src={image.videoSrc}
            autoPlay
            loop
            muted
            playsInline
            controls
            className="max-w-full max-h-[min(80dvh,780px)] object-contain rounded shadow-2xl"
          />
        ) : (
          <img
            src={image.src}
            alt={image.filename}
            className="max-w-full max-h-[min(80dvh,780px)] object-contain rounded shadow-2xl"
          />
        )}
        <div className="mt-3 w-full max-w-lg rounded-lg bg-[#111214]/95 border border-white/10 px-4 py-3 text-sm text-[var(--discord-text)]">
          <div className="font-medium text-heading truncate" title={image.filename}>
            {image.filename}
          </div>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs text-[var(--discord-muted)]">
            <dt>Created</dt>
            <dd className="text-[var(--discord-text)]">
              {formatDate(image.createdAt)}
            </dd>
            <dt>Resolution</dt>
            <dd className="text-[var(--discord-text)]">{res}</dd>
            <dt>Size</dt>
            <dd className="text-[var(--discord-text)]">
              {formatBytes(image.size)}
            </dd>
            {image.videoSrc && (
              <>
                <dt>Playing</dt>
                <dd className="text-[var(--discord-text)]">
                  Looping copy ·{" "}
                  <a
                    href={image.src}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#00a8fc] hover:underline"
                  >
                    original file
                  </a>
                </dd>
              </>
            )}
          </dl>
          <p className="mt-2 text-[10px] text-[var(--discord-muted)]">
            Click outside the image to close
          </p>
        </div>
      </div>
    </div>
  );
}
