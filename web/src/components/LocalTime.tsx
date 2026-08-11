"use client";
import { useEffect, useState } from "react";

/**
 * Formats an ISO timestamp client-side (viewer's timezone).
 * Renders `fallback` on the server to avoid hydration mismatch, then swaps in
 * the local-time label after mount.
 */
export function LocalTime({
  iso,
  fallback = "—",
}: {
  iso: string | null | undefined;
  fallback?: string;
}) {
  const [label, setLabel] = useState(fallback);
  useEffect(() => {
    if (iso) setLabel(new Date(iso).toLocaleString());
  }, [iso]);
  return <>{label}</>;
}
