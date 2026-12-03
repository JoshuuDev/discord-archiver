"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";

interface Props {
  src: string;
  alt: string;
  width?: number | null;
  height?: number | null;
  className?: string;
  maxWidth?: number;
  maxHeight?: number;
  isSpoiler?: boolean;
  href?: string;
  /**
   * When set, this is an animated image the bot re-encoded to a looping MP4:
   * it plays like the GIF it replaced (muted, looped, no controls) instead of
   * as a video with a seek bar. `src` is then only the pre-play fallback.
   */
  videoSrc?: string | null;
  /** First frame of `videoSrc`, painted until it plays. */
  poster?: string | null;
}

/** Scaled image dimensions that fit inside the max box. */
interface FitSize {
  w: number;
  h: number;
}

/** Scale natural size into max box; never upscale past 1. */
function fitSize(
  natW: number,
  natH: number,
  maxW: number,
  maxH: number
): FitSize {
  if (natW <= 0 || natH <= 0) return { w: 0, h: 0 };
  const scale = Math.min(maxW / natW, maxH / natH, 1);
  return {
    w: Math.max(1, Math.round(natW * scale)),
    h: Math.max(1, Math.round(natH * scale)),
  };
}

/**
 * One image in the reader: lazy box, spoiler reveal, optional GIF-like video.
 *
 * The video is not fetched until it is near the viewport, so a page of
 * messages still downloads only what the reader scrolls to — the point of the
 * lazy box — while a looping clip behaves like the GIF it replaced.
 */
export function LazyImage({
  src,
  alt,
  width,
  height,
  className,
  maxWidth = 520,
  maxHeight = 320,
  isSpoiler = false,
  href,
  videoSrc = null,
  poster = null,
}: Props) {
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [revealed, setRevealed] = useState(!isSpoiler);
  const [measured, setMeasured] = useState<{ w: number; h: number } | null>(
    null
  );
  const [inView, setInView] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const knownW = width && width > 0 ? width : measured?.w ?? null;
  const knownH = height && height > 0 ? height : measured?.h ?? null;

  const display = useMemo(() => {
    if (knownW && knownH) {
      return fitSize(knownW, knownH, maxWidth, maxHeight);
    }
    return null;
  }, [knownW, knownH, maxWidth, maxHeight]);

  // Start the clip only once it is close to the viewport (same 300px head
  // start the reader's own lazy loading uses).
  useEffect(() => {
    if (!videoSrc) return;
    const el = wrapRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: "300px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [videoSrc]);

  const onLoad = useCallback(
    (e: React.SyntheticEvent<HTMLImageElement>) => {
      const img = e.currentTarget;
      if ((!width || width <= 0 || !height || height <= 0) && img.naturalWidth) {
        setMeasured({ w: img.naturalWidth, h: img.naturalHeight });
      }
      setLoaded(true);
    },
    [width, height]
  );

  const onVideoMeta = useCallback(
    (e: React.SyntheticEvent<HTMLVideoElement>) => {
      const video = e.currentTarget;
      if (
        (!width || width <= 0 || !height || height <= 0) &&
        video.videoWidth
      ) {
        setMeasured({ w: video.videoWidth, h: video.videoHeight });
      }
    },
    [width, height]
  );

  const onError = useCallback(() => {
    setError(true);
    setLoaded(true);
  }, []);

  // One size for both box and image: preferred pixel fit + aspect-ratio so
  // max-width:100% shrinks height with width (no gray letterboxing).
  const wrapStyle: React.CSSProperties = display
    ? {
        width: display.w,
        maxWidth: "100%",
        aspectRatio: `${knownW} / ${knownH}`,
        height: "auto",
      }
    : {
        maxWidth: "100%",
      };

  const mediaStyle: React.CSSProperties = display
    ? {
        width: "100%",
        height: "100%",
        objectFit: "cover", // box matches aspect; cover ≡ contain here
      }
    : {
        maxWidth: "100%",
        maxHeight,
        width: "auto",
        height: "auto",
        display: "block",
      };

  const revealSpoiler = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setRevealed(true);
    },
    []
  );

  // A spoiler stays a blurred still until it is revealed: an animated image
  // must not start playing behind the blur.
  const showVideo = Boolean(videoSrc) && inView && revealed && !videoFailed;

  const media = showVideo ? (
    <video
      src={videoSrc ?? undefined}
      poster={poster ?? undefined}
      autoPlay
      loop
      muted
      playsInline
      preload="auto"
      onLoadedData={() => setLoaded(true)}
      onLoadedMetadata={onVideoMeta}
      onError={() => {
        // Fall back to the still we already show rather than a broken box.
        setVideoFailed(true);
        setLoaded(true);
      }}
      style={mediaStyle}
    />
  ) : (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={poster && videoSrc ? poster : src}
      alt={alt}
      width={knownW ?? undefined}
      height={knownH ?? undefined}
      loading="lazy"
      onLoad={onLoad}
      onError={onError}
      className={cn(!revealed && "blur-xl scale-105")}
      style={mediaStyle}
      onClick={isSpoiler && !revealed ? revealSpoiler : undefined}
    />
  );

  const img = (
    <div
      ref={wrapRef}
      className={cn(
        "lazy-image-wrap",
        !loaded && "loading",
        loaded && "loaded",
        className
      )}
      style={wrapStyle}
    >
      {!error ? (
        media
      ) : (
        <div className="text-xs text-[var(--discord-muted)] p-3">
          Failed to load image
        </div>
      )}
      {isSpoiler && !revealed && (
        <button
          type="button"
          className="absolute inset-0 z-[2] flex items-center justify-center bg-black/40 text-heading text-xs font-semibold uppercase tracking-wide"
          onClick={revealSpoiler}
        >
          Spoiler
        </button>
      )}
    </div>
  );

  if (href && revealed) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-block max-w-full"
      >
        {img}
      </a>
    );
  }
  return img;
}
