"use client";

import { cn } from "@/lib/utils";

interface Props {
  name: string;
  avatarUrl?: string | null;
  subtitle?: string | null;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const sizeClasses = {
  sm: "w-8 h-8 text-xs",
  md: "w-10 h-10 text-sm",
  lg: "w-12 h-12 text-base",
};

/** Discord-like avatar + name preview for character tools. */
export function CharacterProfilePreview({
  name,
  avatarUrl,
  subtitle,
  size = "md",
  className,
}: Props) {
  const display = name.trim() || "Unnamed";
  const letter = display.charAt(0).toUpperCase() || "?";

  return (
    <div
      className={cn(
        "flex items-center gap-3 rounded-lg bg-black/20 border border-[var(--discord-line)] px-3 py-2",
        className
      )}
    >
      {avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={avatarUrl}
          alt=""
          className={cn(
            "rounded-full object-cover shrink-0 bg-[var(--discord-channel)]",
            sizeClasses[size]
          )}
        />
      ) : (
        <div
          className={cn(
            "rounded-full shrink-0 bg-[var(--discord-accent)]/40 text-white font-semibold flex items-center justify-center",
            sizeClasses[size]
          )}
          aria-hidden
        >
          {letter}
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-heading truncate">{display}</div>
        {subtitle ? (
          <div className="text-xs text-[var(--discord-muted)] truncate">
            {subtitle}
          </div>
        ) : (
          <div className="text-xs text-[var(--discord-muted)]">Preview</div>
        )}
      </div>
    </div>
  );
}
