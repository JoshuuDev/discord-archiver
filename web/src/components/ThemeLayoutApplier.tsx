"use client";

import { useEffect, useState } from "react";
import {
  SETTINGS_CHANGED_EVENT,
  readLocalSettings,
  type LayoutId,
  type MessageTextSize,
  type ThemeId,
  type UserSettings,
} from "@/lib/settings";

const MD_QUERY = "(min-width: 768px)";

function applyTheme(theme: ThemeId) {
  document.documentElement.setAttribute("data-theme", theme);
}

function applyLayout(layout: LayoutId, isDesktop: boolean) {
  const effective =
    !isDesktop && layout !== "default" && layout !== "compact"
      ? "default"
      : layout || "default";
  document.documentElement.setAttribute("data-layout", effective);
}

function applyTextSize(size: MessageTextSize | undefined) {
  const next = size || "default";
  if (next === "default") {
    document.documentElement.removeAttribute("data-text-size");
  } else {
    document.documentElement.setAttribute("data-text-size", next);
  }
}

/** Applies theme + layout + message text size from user settings. */
export function ThemeLayoutApplier() {
  const [isDesktop, setIsDesktop] = useState(true);

  useEffect(() => {
    const mq = window.matchMedia(MD_QUERY);
    const onMq = () => setIsDesktop(mq.matches);
    onMq();
    mq.addEventListener("change", onMq);
    return () => mq.removeEventListener("change", onMq);
  }, []);

  useEffect(() => {
    const apply = (s: UserSettings) => {
      applyTheme(s.theme || "default");
      applyLayout(s.layout || "default", isDesktop);
      applyTextSize(s.messageTextSize);
    };
    apply(readLocalSettings());
    const onSettings = (e: Event) => {
      if (!(e instanceof CustomEvent)) return;
      // SAFETY: SETTINGS_CHANGED_EVENT is dispatched with the parsed
      // UserSettings object as its detail by src/lib/settings.ts.
      const detail = e.detail as UserSettings;
      apply(detail || readLocalSettings());
    };
    window.addEventListener(SETTINGS_CHANGED_EVENT, onSettings);
    return () => window.removeEventListener(SETTINGS_CHANGED_EVENT, onSettings);
  }, [isDesktop]);

  return null;
}
