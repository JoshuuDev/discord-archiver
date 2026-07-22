"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useSession } from "next-auth/react";
import { PanelLeft } from "lucide-react";
import {
  SETTINGS_CHANGED_EVENT,
  persistSettings,
  readLocalSettings,
  type UserSettings,
} from "@/lib/settings";
import {
  SectionSidebar,
  type ChapterListItem,
  type SectionListItem,
} from "./SectionSidebar";

const WIDTH_KEY = "archiver.sidebarWidth";
const MIN_W = 200;
const MAX_W = 420;
const DEFAULT_W = 240;

interface Props {
  sections: SectionListItem[];
  chapters?: ChapterListItem[];
  activeSectionId?: string | null;
  children: React.ReactNode;
  showAdminLink?: boolean;
}

export function ReaderShell({
  sections,
  chapters = [],
  activeSectionId: initialActive,
  children,
  showAdminLink = false,
}: Props) {
  const { status } = useSession();
  const signedIn = status === "authenticated";

  const [width, setWidth] = useState(DEFAULT_W);
  const [activeSectionId, setActiveSectionId] = useState<string | null>(
    initialActive ?? null
  );
  const [settings, setSettings] = useState<UserSettings>(readLocalSettings);
  const pathname = usePathname();
  const dragging = useRef(false);
  const startX = useRef(0);
  const startW = useRef(DEFAULT_W);

  useEffect(() => {
    setSettings(readLocalSettings());
    const onSettings = (e: Event) => {
      const detail = (e as CustomEvent<UserSettings>).detail;
      if (detail) setSettings(detail);
      else setSettings(readLocalSettings());
    };
    window.addEventListener(SETTINGS_CHANGED_EVENT, onSettings);
    return () => window.removeEventListener(SETTINGS_CHANGED_EVENT, onSettings);
  }, []);

  const sidebarHidden = Boolean(settings.sectionSidebarHidden);
  const showMessageCounts = settings.showSectionMessageCounts !== false;

  async function applySettings(next: UserSettings) {
    setSettings(next);
    await persistSettings(next, { syncRemote: signedIn });
  }

  function toggleSidebarHidden(hidden: boolean) {
    void applySettings({ ...settings, sectionSidebarHidden: hidden });
  }

  useEffect(() => {
    const m = pathname?.match(/^\/section\/([^/]+)/);
    if (m) setActiveSectionId(m[1]);
    else if (pathname === "/") setActiveSectionId(null);
  }, [pathname]);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ sectionId: string | null }>).detail;
      setActiveSectionId(detail?.sectionId ?? null);
    };
    window.addEventListener("archiver:active-section", handler);
    return () => window.removeEventListener("archiver:active-section", handler);
  }, []);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(WIDTH_KEY);
      if (saved) {
        const n = Number(saved);
        if (Number.isFinite(n)) setWidth(Math.min(MAX_W, Math.max(MIN_W, n)));
      }
    } catch {
      // ignore
    }
  }, []);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      dragging.current = true;
      startX.current = e.clientX;
      startW.current = width;
      (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
    },
    [width]
  );

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!dragging.current) return;
      const dx = e.clientX - startX.current;
      const next = Math.min(MAX_W, Math.max(MIN_W, startW.current + dx));
      setWidth(next);
    };
    const onUp = () => {
      if (!dragging.current) return;
      dragging.current = false;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      setWidth((w) => {
        try {
          localStorage.setItem(WIDTH_KEY, String(w));
        } catch {
          // ignore
        }
        return w;
      });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, []);

  return (
    <div className="flex h-screen">
      {!sidebarHidden && (
        <>
          <aside
            className="flex-shrink-0 bg-[var(--discord-sidebar)] flex flex-col"
            style={{ width }}
          >
            <SectionSidebar
              sections={sections}
              chapters={chapters}
              activeId={activeSectionId}
              showAdminLink={showAdminLink}
              showMessageCounts={showMessageCounts}
              onHideSidebar={() => toggleSidebarHidden(true)}
            />
          </aside>
          <div
            className="sidebar-resize-handle"
            onPointerDown={onPointerDown}
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize section list"
          />
        </>
      )}
      <main className="flex-1 flex flex-col min-w-0 bg-[var(--discord-bg)] h-full overflow-hidden relative">
        {sidebarHidden && (
          <button
            type="button"
            onClick={() => toggleSidebarHidden(false)}
            title="Show section sidebar"
            aria-label="Show section sidebar"
            className="absolute left-2 top-3 z-20 p-1.5 rounded-md bg-[var(--discord-sidebar)] border border-black/30 text-[var(--discord-muted)] hover:text-white hover:bg-[var(--discord-hover)] shadow-md"
          >
            <PanelLeft className="w-4 h-4" />
          </button>
        )}
        {children}
      </main>
    </div>
  );
}
