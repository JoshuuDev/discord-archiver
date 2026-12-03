"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  Download,
  FileText,
  GitMerge,
  Home,
  List,
  Lock,
  Menu,
  UserCog,
  UserRound,
  Users,
  X,
} from "lucide-react";
import type { CapabilityId } from "@/lib/capabilities";
import { cn } from "@/lib/utils";

type NavItem = {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  /** Capability that opens the page; null = Administrator only (overview). */
  capability: CapabilityId | null;
};

const GROUPS: { title: string | null; items: NavItem[] }[] = [
  { title: null, items: [{ href: "/admin", label: "Overview", icon: Home, capability: null }] },
  {
    title: "Archive",
    items: [
      { href: "/admin/jobs", label: "Extraction jobs", icon: Download, capability: "jobs" },
      { href: "/admin/sections", label: "Sections", icon: List, capability: "sections" },
      { href: "/admin/toc", label: "Import a TOC", icon: FileText, capability: "toc" },
      { href: "/admin/chapters", label: "Chapters", icon: BookOpen, capability: "chapters" },
      { href: "/admin/combine", label: "Combine channels", icon: GitMerge, capability: "combine" },
    ],
  },
  {
    title: "People",
    items: [
      { href: "/admin/members", label: "Members & roles", icon: Users, capability: "roles" },
      { href: "/admin/character-presets", label: "Character presets", icon: UserRound, capability: "presets" },
      { href: "/admin/permissions", label: "Permissions", icon: Lock, capability: "permissions" },
    ],
  },
  {
    title: "Insights",
    items: [{ href: "/admin/analytics", label: "Analytics", icon: BarChart3, capability: "analytics" }],
  },
  {
    title: "More",
    items: [
      { href: "/admin/users", label: "Legacy user overrides", icon: UserCog, capability: "users" },
    ],
  },
];

/** Title of the group a path belongs to, for the page header's breadcrumb. */
export function adminGroupFor(pathname: string): string | null {
  for (const g of GROUPS) {
    if (g.items.some((i) => i.href !== "/admin" && pathname.startsWith(i.href))) {
      return g.title;
    }
  }
  return null;
}

/**
 * The admin area's left rail: tools grouped by what they work on. Desktop keeps
 * it docked; phones open it as a drawer from the menu button.
 */
export function AdminNav({
  allowed,
  isAdmin,
  userName,
  runningJobs,
}: {
  allowed: CapabilityId[];
  isAdmin: boolean;
  userName: string | null;
  runningJobs: number;
}) {
  const pathname = usePathname() ?? "/admin";
  // The drawer remembers which page it was opened on, so following a link
  // closes it without an effect.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const setOpen = (v: boolean) => setOpenOn(v ? pathname : null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenOn(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const can = (i: NavItem) => (i.capability ? isAdmin || allowed.includes(i.capability) : isAdmin);
  const active = (href: string) =>
    href === "/admin" ? pathname === "/admin" : pathname.startsWith(href);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="md:hidden fixed left-3 top-3 z-40 inline-flex items-center justify-center w-10 h-10 rounded-lg bg-[var(--discord-raise)] border border-[var(--discord-line)] text-[var(--discord-text)] chrome-focus"
        aria-label="Open admin menu"
        aria-expanded={open}
        aria-controls="admin-nav"
      >
        <Menu className="w-5 h-5" />
      </button>
      {open && (
        <button
          type="button"
          tabIndex={-1}
          aria-label="Close admin menu"
          className="md:hidden fixed inset-0 z-40 bg-black/50"
          onClick={() => setOpen(false)}
        />
      )}
      <aside
        id="admin-nav"
        aria-label="Admin"
        className={cn(
          "bg-[var(--discord-sidebar)] border-r border-[var(--discord-line)] flex flex-col w-60 flex-shrink-0",
          "fixed inset-y-0 left-0 z-50 transition-transform duration-200 md:static md:translate-x-0 md:z-auto md:h-dvh md:sticky md:top-0",
          open ? "translate-x-0 shadow-2xl" : "-translate-x-full"
        )}
      >
        <div className="flex items-center gap-2.5 px-4 pt-4 pb-2">
          <span className="w-8 h-8 rounded-lg grid place-items-center bg-[var(--discord-accent-soft)] text-accent" aria-hidden>
            <BookOpen className="w-4 h-4" />
          </span>
          <span className="flex-1 min-w-0">
            <span className="block text-sm font-semibold text-heading">Discord Archiver admin</span>
            {userName && (
              <span className="block truncate text-xs text-[var(--discord-muted)]">{userName}</span>
            )}
          </span>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="md:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg text-[var(--discord-muted)] hover:bg-[var(--discord-hover)] chrome-focus"
            aria-label="Close admin menu"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <nav className="flex-1 overflow-y-auto px-2.5 pb-4">
          {GROUPS.map((g) => {
            const items = g.items.filter(can);
            if (items.length === 0) return null;
            return (
              <div key={g.title ?? "top"}>
                {g.title && (
                  <h2 className="mt-4 mb-1 px-2.5 text-xs font-semibold text-[var(--discord-muted)]">
                    {g.title}
                  </h2>
                )}
                {items.map((i) => {
                  const Icon = i.icon;
                  const on = active(i.href);
                  return (
                    <Link
                      key={i.href}
                      href={i.href}
                      aria-current={on ? "page" : undefined}
                      className={cn(
                        "chrome-focus flex items-center gap-2.5 rounded-lg px-2.5 py-2 my-px text-sm transition-colors",
                        on
                          ? "bg-[var(--discord-accent-soft)] text-heading font-semibold"
                          : "text-[var(--discord-muted)] hover:bg-[var(--discord-hover)] hover:text-[var(--discord-text)]"
                      )}
                    >
                      <Icon className={cn("w-4 h-4 flex-shrink-0", on && "text-accent")} />
                      <span className="flex-1 truncate">{i.label}</span>
                      {i.href === "/admin/jobs" && runningJobs > 0 && (
                        <span className="chip chip-accent" title={`${runningJobs} running`}>
                          <span className="pulse-dot" aria-hidden />
                          {runningJobs}
                        </span>
                      )}
                    </Link>
                  );
                })}
              </div>
            );
          })}
        </nav>
        <div className="p-2.5 border-t border-[var(--discord-line)]">
          <Link
            href="/"
            className="chrome-focus flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-[var(--discord-muted)] hover:bg-[var(--discord-hover)] hover:text-[var(--discord-text)]"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to the reader
          </Link>
        </div>
      </aside>
    </>
  );
}
