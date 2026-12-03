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
import {
  MOBILE_NAV_ID,
  ReaderChromeProvider,
} from "./ReaderChromeContext";
import { SearchPanelProvider } from "./SearchPanelContext";
import { SearchResultsPanel } from "./SearchResultsPanel";
import { cn } from "@/lib/utils";

const WIDTH_KEY = "archiver.sidebarWidth";
const MIN_W = 200;
const MAX_W = 420;
const DEFAULT_W = 240;
const MD_QUERY = "(min-width: 768px)";

/** CSS custom property for the resizable sidebar width. */
type SidebarStyle = React.CSSProperties & { "--sidebar-w": string };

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
  const drawerRef = useRef<HTMLElement | null>(null);
  const previouslyFocused = useRef<HTMLElement | null>(null);

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [isDesktop, setIsDesktop] = useState(true);

  useEffect(() => {
    setSettings(readLocalSettings());
    const onSettings = (e: Event) => {
      // SAFETY: this listener is registered only for SETTINGS_CHANGED_EVENT
      // (below), which broadcastSettingsChanged dispatches as a
      // CustomEvent<UserSettings>.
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
    const m = pathname?.match(/^\/(?:editor\/)?section\/([^/]+)/);
    if (m) setActiveSectionId(m[1]);
    else if (pathname === "/" || pathname === "/editor") setActiveSectionId(null);
  }, [pathname]);

  useEffect(() => {
    const handler = (e: Event) => {
      // SAFETY: this listener is registered only for "archiver:active-section"
      // (below), which ActiveSectionSetter dispatches as a
      // CustomEvent<{ sectionId: string | null }>.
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

  // Track md breakpoint; auto-open drawer on home when mobile
  useEffect(() => {
    const mq = window.matchMedia(MD_QUERY);
    const apply = () => {
      const desktop = mq.matches;
      setIsDesktop(desktop);
      if (desktop) setMobileNavOpen(false);
    };
    apply();
    if (!mq.matches && (pathname === "/" || pathname === "/editor")) {
      setMobileNavOpen(true);
    }
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initial open only on mount
  }, []);

  // Mobile: close drawer on section pages; re-open on home so sections are discoverable
  useEffect(() => {
    if (isDesktop) return;
    if (pathname?.includes("/section/")) {
      setMobileNavOpen(false);
    } else if (pathname === "/" || pathname === "/editor") {
      setMobileNavOpen(true);
    }
  }, [pathname, isDesktop]);

  // Escape closes mobile drawer
  useEffect(() => {
    if (!mobileNavOpen || isDesktop) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileNavOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileNavOpen, isDesktop]);

  // Body scroll lock + focus management when mobile drawer open
  useEffect(() => {
    if (isDesktop || !mobileNavOpen) {
      document.body.style.overflow = "";
      return;
    }
    document.body.style.overflow = "hidden";
    previouslyFocused.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const t = window.setTimeout(() => {
      const root = drawerRef.current;
      if (!root) return;
      const focusable = root.querySelector<HTMLElement>(
        'button, [href], select, input, [tabindex]:not([tabindex="-1"])'
      );
      focusable?.focus();
    }, 50);
    return () => {
      window.clearTimeout(t);
      document.body.style.overflow = "";
      previouslyFocused.current?.focus?.();
    };
  }, [mobileNavOpen, isDesktop]);

  // Focus trap inside drawer
  useEffect(() => {
    if (!mobileNavOpen || isDesktop) return;
    const root = drawerRef.current;
    if (!root) return;
    const onTab = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const nodes = root.querySelectorAll<HTMLElement>(
        'button, [href], select, input, [tabindex]:not([tabindex="-1"])'
      );
      const list = Array.from(nodes).filter(
        (el) => !el.hasAttribute("disabled") && el.offsetParent !== null
      );
      if (list.length === 0) return;
      const first = list[0];
      const last = list[list.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    root.addEventListener("keydown", onTab);
    return () => root.removeEventListener("keydown", onTab);
  }, [mobileNavOpen, isDesktop]);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      dragging.current = true;
      startX.current = e.clientX;
      startW.current = width;
      if (e.target instanceof Element) {
        e.target.setPointerCapture?.(e.pointerId);
      }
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

  // Desktop: honor hide setting. Mobile: always render as off-canvas drawer.
  const showDesktopSidebar = !sidebarHidden;
  const sidebarStyle: SidebarStyle | undefined = showDesktopSidebar
    ? { "--sidebar-w": `${width}px` }
    : undefined;

  return (
    <ReaderChromeProvider
      mobileNavOpen={mobileNavOpen}
      setMobileNavOpen={setMobileNavOpen}
    >
      {/*
        Search state lives here (not in the header bar) so the results panel
        survives the navigation a result click triggers, and so both reader and
        editor pages — which this shell wraps — share one search.
      */}
      <SearchPanelProvider sectionId={activeSectionId}>
      <div className="flex h-screen h-dvh overflow-hidden">
        {/* Skip links — first tab stops for keyboard users */}
        <a
          href="#account"
          className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:top-2 focus:left-2 focus:px-3 focus:py-2 focus:rounded-md focus:bg-white focus:text-black focus:shadow-lg"
        >
          Skip to sign in
        </a>
        <a
          href={`#${MOBILE_NAV_ID}`}
          className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:top-2 focus:left-2 focus:px-3 focus:py-2 focus:rounded-md focus:bg-white focus:text-black focus:shadow-lg"
        >
          Skip to sections
        </a>
        <a
          href="#reader"
          className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:top-2 focus:left-2 focus:px-3 focus:py-2 focus:rounded-md focus:bg-white focus:text-black focus:shadow-lg"
        >
          Skip to content
        </a>

        {/* Mobile backdrop */}
        <button
          type="button"
          tabIndex={mobileNavOpen && !isDesktop ? 0 : -1}
          className={cn(
            "mobile-nav-backdrop fixed inset-0 z-30 bg-black/50 md:hidden border-0 p-0 cursor-default",
            mobileNavOpen
              ? "opacity-100 pointer-events-auto"
              : "opacity-0 pointer-events-none"
          )}
          aria-label="Close section list"
          onClick={() => setMobileNavOpen(false)}
        />

        {/*
          Main content first in the DOM so keyboard focus reaches the reader
          chrome (title, sign-in, settings, search) before the section list.
          The sidebar and resize handle are pulled back to the left with
          order-first, so the visual layout is unchanged.
        */}
        <main
          id="reader"
          tabIndex={-1}
          className="flex-1 flex flex-col min-w-0 bg-[var(--discord-bg)] h-full overflow-hidden relative"
        >
          {sidebarHidden && (
            <button
              type="button"
              onClick={() => toggleSidebarHidden(false)}
              title="Show section sidebar"
              aria-label="Show section sidebar"
              className="hidden md:inline-flex absolute left-3 top-2.5 z-20 items-center justify-center w-9 h-9 rounded-md bg-[var(--discord-sidebar)] border border-[var(--discord-line)] text-[var(--discord-muted)] hover:text-heading hover:bg-[var(--discord-hover)] shadow-md chrome-focus"
            >
              <PanelLeft className="w-4 h-4" />
            </button>
          )}
          {children}
        </main>

        {/*
          Sidebar:
          - Mobile: fixed off-canvas drawer (always in DOM; toggled with translate)
          - Desktop: permanent flex column with resizable width (hidden if settings)
        */}
        <aside
          ref={drawerRef}
          id={MOBILE_NAV_ID}
          className={cn(
            "mobile-nav-drawer bg-[var(--discord-sidebar)] flex flex-col safe-pt md:border-r md:border-[var(--discord-line)]",
            // Mobile drawer — width fixed via class; desktop width via --sidebar-w
            "fixed inset-y-0 left-0 z-40 w-[min(85vw,20rem)] max-w-full shadow-2xl",
            mobileNavOpen ? "translate-x-0" : "-translate-x-full",
            // Desktop column
            "order-first md:static md:z-auto md:translate-x-0 md:shadow-none md:max-w-none",
            "md:w-[var(--sidebar-w,240px)]",
            showDesktopSidebar
              ? "md:flex md:flex-shrink-0"
              : "md:hidden md:w-0"
          )}
          style={sidebarStyle}
          role={!isDesktop ? "dialog" : undefined}
          aria-modal={!isDesktop && mobileNavOpen ? true : undefined}
          aria-label="Section navigation"
          aria-hidden={!isDesktop && !mobileNavOpen ? true : undefined}
        >
          <SectionSidebar
            sections={sections}
            chapters={chapters}
            activeId={activeSectionId}
            showAdminLink={showAdminLink}
            showMessageCounts={showMessageCounts}
            onHideSidebar={() => toggleSidebarHidden(true)}
            onNavigate={() => {
              if (!isDesktop) setMobileNavOpen(false);
            }}
          />
        </aside>

        {showDesktopSidebar && (
          <div
            className="sidebar-resize-handle order-first max-md:hidden"
            onPointerDown={onPointerDown}
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize section list"
          />
        )}

        {/* Search results: a real column on desktop, full screen on phones. */}
        <SearchResultsPanel sectionId={activeSectionId} />
      </div>
      </SearchPanelProvider>
    </ReaderChromeProvider>
  );
}
