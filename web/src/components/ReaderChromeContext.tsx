"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  type ReactNode,
} from "react";

export interface ReaderChromeContextValue {
  /** Whether the mobile off-canvas nav drawer is open */
  mobileNavOpen: boolean;
  openMobileNav: () => void;
  closeMobileNav: () => void;
  toggleMobileNav: () => void;
  /** DOM id of the mobile nav drawer (for aria-controls) */
  mobileNavId: string;
  /** Desktop: whether the section sidebar is collapsed */
  sidebarHidden: boolean;
  toggleSidebar: () => void;
}

const ReaderChromeContext = createContext<ReaderChromeContextValue | null>(
  null
);

export const MOBILE_NAV_ID = "archiver-mobile-nav";

export function ReaderChromeProvider({
  mobileNavOpen,
  setMobileNavOpen,
  sidebarHidden,
  toggleSidebar,
  children,
}: {
  mobileNavOpen: boolean;
  setMobileNavOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  sidebarHidden: boolean;
  toggleSidebar: () => void;
  children: ReactNode;
}) {
  const openMobileNav = useCallback(() => setMobileNavOpen(true), [setMobileNavOpen]);
  const closeMobileNav = useCallback(
    () => setMobileNavOpen(false),
    [setMobileNavOpen]
  );
  const toggleMobileNav = useCallback(
    () => setMobileNavOpen((prev) => !prev),
    [setMobileNavOpen]
  );

  const value = useMemo(
    () => ({
      mobileNavOpen,
      openMobileNav,
      closeMobileNav,
      toggleMobileNav,
      mobileNavId: MOBILE_NAV_ID,
      sidebarHidden,
      toggleSidebar,
    }),
    [mobileNavOpen, openMobileNav, closeMobileNav, toggleMobileNav, sidebarHidden, toggleSidebar]
  );

  return (
    <ReaderChromeContext.Provider value={value}>
      {children}
    </ReaderChromeContext.Provider>
  );
}

export function useReaderChrome(): ReaderChromeContextValue | null {
  return useContext(ReaderChromeContext);
}
