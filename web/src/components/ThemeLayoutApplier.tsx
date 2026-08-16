"use client";

import { useEffect, useState } from "react";
import {
  SETTINGS_CHANGED_EVENT,
  readLocalSettings,
  type LayoutId,
  type ThemeId,
  type UserSettings,
} from "@/lib/settings";

const MD_QUERY = "(min-width: 768px)";

function applyTheme(theme: ThemeId) {
  const root = document.documentElement;
  root.setAttribute("data-theme", theme);
}

function applyLayout(layout: LayoutId, isDesktop: boolean) {
  const root = document.documentElement;
  // Non-default layouts are desktop-only
  const effective =
    !isDesktop && layout !== "default" ? "default" : layout || "default";
  root.setAttribute("data-layout", effective);
}

/** Applies theme + layout CSS vars/attributes from user settings. */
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
