import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import {
  format,
  isToday,
  isYesterday,
  isThisYear,
} from "date-fns";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Discord-style compact timestamp to avoid wrapping / height jump. */
export function formatDiscordTimestamp(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  const time = format(d, "h:mm a");
  if (isToday(d)) return `Today at ${time}`;
  if (isYesterday(d)) return `Yesterday at ${time}`;
  if (isThisYear(d)) return `${format(d, "MMM d")} at ${time}`;
  return `${format(d, "MMM d, yyyy")} at ${time}`;
}

export function getMinioUrl(key: string | null | undefined, bucket: string): string | null {
  if (!key) return null;
  // Browser-facing base via Caddy /files/* (no trailing slash)
  const base = process.env.MINIO_PUBLIC_URL || "http://localhost/files";
  return `${base}/${bucket}/${key}`;
}

/** Discord MessageFlags bit for HAS_SNAPSHOT (forward). */
export const MESSAGE_FLAG_HAS_SNAPSHOT = 1 << 14;

/** Message types */
export const MESSAGE_TYPE_REPLY = 19;
export const MESSAGE_TYPE_CHAT_INPUT_COMMAND = 20;
export const MESSAGE_TYPE_CONTEXT_MENU_COMMAND = 23;
