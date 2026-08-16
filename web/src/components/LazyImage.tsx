"use client";

import { useState, useCallback, useMemo } from "react";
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
}: Props) {
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [revealed, setRevealed] = useState(!isSpoiler);
  const [measured, setMeasured] = useState<{ w: number; h: number } | null>(
    null
  );

  const knownW = width && width > 0 ? width : measured?.w ?? null;
  const knownH = height && height > 0 ? height : measured?.h ?? null;

  const display = useMemo(() => {
    if (knownW && knownH) {
      return fitSize(knownW, knownH, maxWidth, maxHeight);
    }
    return null;
  }, [knownW, knownH, maxWidth, maxHeight]);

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

  const imgStyle: React.CSSProperties = display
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

  const img = (
    <div
      className={cn(
        "lazy-image-wrap",
        !loaded && "loading",
        loaded && "loaded",
        className
      )}
      style={wrapStyle}
    >
      {!error ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={alt}
          width={knownW ?? undefined}
          height={knownH ?? undefined}
          loading="lazy"
          onLoad={onLoad}
          onError={onError}
          className={cn(!revealed && "blur-xl scale-105")}
          style={imgStyle}
          onClick={
            isSpoiler && !revealed
              ? (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setRevealed(true);
                }
              : undefined
          }
        />
      ) : (
        <div className="text-xs text-[var(--discord-muted)] p-3">
          Failed to load image
        </div>
      )}
      {isSpoiler && !revealed && (
        <button
          type="button"
          className="absolute inset-0 z-[2] flex items-center justify-center bg-black/40 text-white text-xs font-semibold uppercase tracking-wide"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setRevealed(true);
          }}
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
