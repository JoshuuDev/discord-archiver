"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signIn, signOut, useSession } from "next-auth/react";
import { MoreVertical, Settings } from "lucide-react";
import { canAccessAdmin, canAccessEditor } from "@/lib/roles";
import { COPY } from "@/lib/copy";
import { SettingsModal } from "./SettingsModal";
import { ArchiveFaq } from "./ArchiveFaq";
import { ArchiveSearchBar } from "./ArchiveSearchBar";
import { useToast } from "./Toast";
import { cn } from "@/lib/utils";

const TOAST_FLAG = "archiver.signedInToast";

interface Props {
  className?: string;
  /** Current section id for Editor Mode deep link */
  sectionId?: string | null;
  /** Show Editor Mode / Admin even when not on section page */
  compact?: boolean;
}

export function UserChrome({ className, sectionId, compact }: Props) {
  const { data: session, status } = useSession();
  const pathname = usePathname();
  const { toast } = useToast();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const role = session?.user?.role ?? null;
  const signedIn = status === "authenticated" && !!session?.user;
  const name =
    session?.user?.name ||
    session?.user?.username ||
    "User";

  const sectionFromPath =
    sectionId ??
    (() => {
      const m = pathname?.match(/\/(?:editor\/)?section\/([^/]+)/);
      return m?.[1] ?? null;
    })();

  const inEditor = pathname?.startsWith("/editor");
  const editorHref = sectionFromPath
    ? `/editor/section/${sectionFromPath}`
    : "/editor";

  const showEditorLink = signedIn && canAccessEditor(role) && !inEditor;
  const showAdminLink = signedIn && canAccessAdmin(role);

  useEffect(() => {
    if (!signedIn || status !== "authenticated") return;
    try {
      if (localStorage.getItem(TOAST_FLAG) === "1") return;
      localStorage.setItem(TOAST_FLAG, "1");
      toast(COPY.signInToast(name));
    } catch {
      // ignore
    }
  }, [signedIn, status, name, toast]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (menuRef.current && !(e.target instanceof Node && menuRef.current.contains(e.target))) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  return (
    <>
      <div
        id="account"
        className={cn(
          "flex items-center gap-1.5 sm:gap-2 flex-shrink-0 justify-end",
          className
        )}
      >
        {/* Desktop: full chrome */}
        <div className="hidden md:flex items-center gap-2 flex-wrap justify-end">
          {showEditorLink && (
            <Link
              href={editorHref}
              className="text-xs font-medium px-2.5 py-1.5 rounded bg-[var(--discord-accent)]/20 text-accent hover:bg-[var(--discord-accent)]/30 border border-[var(--discord-accent)]/40"
            >
              Editor Mode
            </Link>
          )}

          {showAdminLink && (
            <Link
              href="/admin"
              className="text-xs font-medium px-2.5 py-1.5 rounded text-[var(--discord-muted)] hover:text-heading hover:bg-[var(--discord-hover)]"
            >
              Admin
            </Link>
          )}

          {signedIn ? (
            <>
              <span
                className={cn(
                  "text-sm text-heading truncate max-w-[140px]",
                  compact && "max-w-[100px]"
                )}
                title={name}
              >
                {name}
              </span>
              <button
                type="button"
                onClick={() => signOut({ callbackUrl: "/" })}
                className="text-xs text-[var(--discord-muted)] hover:text-heading px-2 py-1.5 rounded hover:bg-[var(--discord-hover)]"
              >
                Sign out
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() =>
                signIn("discord", {
                  callbackUrl: pathname || "/",
                })
              }
              className="text-xs font-medium px-3 py-1.5 rounded bg-[var(--discord-accent)] hover:bg-[color-mix(in_srgb,var(--discord-accent)_86%,#000)] text-white"
            >
              Sign in with Discord
            </button>
          )}
        </div>

        {/* Mobile: primary action + overflow menu */}
        <div className="flex md:hidden items-center gap-0.5">
          {!signedIn && (
            <button
              type="button"
              onClick={() =>
                signIn("discord", {
                  callbackUrl: pathname || "/",
                })
              }
              className="text-xs font-medium px-2.5 py-2 min-h-11 rounded bg-[var(--discord-accent)] hover:bg-[color-mix(in_srgb,var(--discord-accent)_86%,#000)] text-white chrome-focus"
            >
              Sign in
            </button>
          )}

          {(signedIn || showEditorLink || showAdminLink) && (
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((o) => !o)}
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                aria-label="Account menu"
                className="inline-flex items-center justify-center min-w-11 min-h-11 rounded-md text-[var(--discord-muted)] hover:text-heading hover:bg-[var(--discord-hover)] chrome-focus"
              >
                <MoreVertical className="w-5 h-5" aria-hidden />
              </button>
              {menuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 top-full mt-1 z-50 min-w-[11rem] py-1.5 rounded-lg bg-[var(--discord-raise)] border border-[var(--discord-line)] shadow-xl text-sm"
                >
                  {signedIn && (
                    <div className="px-3 py-2 text-heading font-medium truncate border-b border-[var(--discord-line)] max-w-[14rem]">
                      {name}
                    </div>
                  )}
                  {showEditorLink && (
                    <Link
                      role="menuitem"
                      href={editorHref}
                      onClick={() => setMenuOpen(false)}
                      className="block px-3 py-2.5 text-accent hover:bg-[var(--discord-hover)]"
                    >
                      Editor Mode
                    </Link>
                  )}
                  {showAdminLink && (
                    <Link
                      role="menuitem"
                      href="/admin"
                      onClick={() => setMenuOpen(false)}
                      className="block px-3 py-2.5 text-[var(--discord-text)] hover:bg-[var(--discord-hover)]"
                    >
                      Admin
                    </Link>
                  )}
                  {inEditor && (
                    <Link
                      role="menuitem"
                      href={sectionFromPath ? `/section/${sectionFromPath}` : "/"}
                      onClick={() => setMenuOpen(false)}
                      className="block px-3 py-2.5 text-[var(--discord-text)] hover:bg-[var(--discord-hover)]"
                    >
                      Exit Editor Mode
                    </Link>
                  )}
                  {signedIn && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        void signOut({ callbackUrl: "/" });
                      }}
                      className="w-full text-left px-3 py-2.5 text-[var(--discord-muted)] hover:text-heading hover:bg-[var(--discord-hover)]"
                    >
                      Sign out
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <ArchiveFaq />

        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          title={COPY.settings}
          aria-label={COPY.settings}
          className="inline-flex items-center justify-center min-w-11 min-h-11 md:min-w-0 md:min-h-0 md:p-1.5 rounded-md text-[var(--discord-muted)] hover:text-heading hover:bg-[var(--discord-hover)] chrome-focus"
        >
          <Settings className="w-5 h-5 md:w-4 md:h-4" />
        </button>

        {/* Far right: archive search (results open in the panel ReaderShell owns) */}
        <ArchiveSearchBar />
      </div>

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
      />
    </>
  );
}
