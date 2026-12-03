"use client";

import { Menu, PanelLeft, PanelLeftClose, X } from "lucide-react";
import { useReaderChrome } from "./ReaderChromeContext";
import { cn } from "@/lib/utils";

interface Props {
  className?: string;
}

/**
 * Hamburger control for the mobile section drawer.
 * Hidden at md+, where the same spot holds the sidebar show/hide toggle.
 */
export function MobileNavToggle({ className }: Props) {
  const chrome = useReaderChrome();
  if (!chrome) return null;

  const { mobileNavOpen, toggleMobileNav, mobileNavId, sidebarHidden, toggleSidebar } = chrome;
  const sidebarLabel = sidebarHidden ? "Show section sidebar" : "Hide section sidebar";

  return (
    <>
    {/* Desktop: the sidebar toggle sits in the title bar, beside the title. */}
    <button
      type="button"
      onClick={toggleSidebar}
      aria-expanded={!sidebarHidden}
      aria-controls={mobileNavId}
      aria-label={sidebarLabel}
      title={sidebarLabel}
      className={cn(
        "hidden md:inline-flex flex-shrink-0 items-center justify-center",
        "w-8 h-8 -ml-1.5 rounded-md",
        "text-[var(--discord-muted)] hover:text-heading hover:bg-[var(--discord-hover)]",
        "chrome-focus"
      )}
    >
      {sidebarHidden ? (
        <PanelLeft className="w-[18px] h-[18px]" aria-hidden />
      ) : (
        <PanelLeftClose className="w-[18px] h-[18px]" aria-hidden />
      )}
    </button>
    <button
      type="button"
      onClick={toggleMobileNav}
      aria-expanded={mobileNavOpen}
      aria-controls={mobileNavId}
      aria-label={mobileNavOpen ? "Close section list" : "Open section list"}
      title={mobileNavOpen ? "Close section list" : "Open section list"}
      className={cn(
        "md:hidden flex-shrink-0 inline-flex items-center justify-center",
        "min-w-11 min-h-11 -ml-1.5 rounded-md",
        "text-[var(--discord-muted)] hover:text-heading hover:bg-[var(--discord-hover)]",
        "chrome-focus",
        className
      )}
    >
      {mobileNavOpen ? (
        <X className="w-5 h-5" aria-hidden />
      ) : (
        <Menu className="w-5 h-5" aria-hidden />
      )}
    </button>
    </>
  );
}
