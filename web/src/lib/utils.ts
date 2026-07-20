import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatDiscordTimestamp(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function getMinioUrl(key: string | null | undefined, bucket: string): string | null {
  if (!key) return null;
  const base = process.env.MINIO_PUBLIC_URL || "http://localhost:9000";
  return `${base}/${bucket}/${key}`;
}
