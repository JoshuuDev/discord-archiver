"use client";

import { Menu, X } from "lucide-react";
import { useReaderChrome } from "./ReaderChromeContext";
import { cn } from "@/lib/utils";

interface Props {
  className?: string;
}

/**
 * Hamburger control for the mobile section drawer.
 * Hidden at md+ where the permanent sidebar is used.
 */
export function MobileNavToggle({ className }: Props) {
  const chrome = useReaderChrome();
  if (!chrome) return null;

  const { mobileNavOpen, toggleMobileNav, mobileNavId } = chrome;

  return (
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
        "text-[var(--discord-muted)] hover:text-white hover:bg-[var(--discord-hover)]",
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
  );
}
