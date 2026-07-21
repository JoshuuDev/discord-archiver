"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signIn, signOut, useSession } from "next-auth/react";
import { Settings } from "lucide-react";
import { canAccessAdmin, canAccessEditor } from "@/lib/roles";
import type { AppRole } from "@prisma/client";
import { COPY } from "@/lib/copy";
import { SettingsModal } from "./SettingsModal";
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

  const role = (session?.user?.role as AppRole | null | undefined) ?? null;
  const signedIn = status === "authenticated" && !!session?.user;
  const name =
    session?.user?.name ||
    session?.user?.username ||
    "User";

  // Derive section from path if not provided
  const sectionFromPath =
    sectionId ??
    (() => {
      const m = pathname?.match(/\/(?:editor\/)?section\/([^/]+)/);
      return m?.[1] ?? null;
    })();

  const inEditor = pathname?.startsWith("/editor");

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

  return (
    <>
      <div
        className={cn(
          "flex items-center gap-2 flex-shrink-0 flex-wrap justify-end",
          className
        )}
      >
        {signedIn && canAccessEditor(role) && !inEditor && (
          <Link
            href={
              sectionFromPath
                ? `/editor/section/${sectionFromPath}`
                : "/editor"
            }
            className="text-xs font-medium px-2.5 py-1.5 rounded bg-[var(--discord-accent)]/20 text-[#c9cdfb] hover:bg-[var(--discord-accent)]/30 border border-[var(--discord-accent)]/40"
          >
            Editor Mode
          </Link>
        )}

        {signedIn && canAccessAdmin(role) && (
          <Link
            href="/admin"
            className="text-xs font-medium px-2.5 py-1.5 rounded text-[var(--discord-muted)] hover:text-white hover:bg-[var(--discord-hover)]"
          >
            Admin
          </Link>
        )}

        {signedIn ? (
          <>
            <span
              className={cn(
                "text-sm text-white truncate max-w-[140px]",
                compact && "max-w-[100px]"
              )}
              title={name}
            >
              {name}
            </span>
            <button
              type="button"
              onClick={() => signOut({ callbackUrl: "/" })}
              className="text-xs text-[var(--discord-muted)] hover:text-white px-2 py-1.5 rounded hover:bg-[var(--discord-hover)]"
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
            className="text-xs font-medium px-3 py-1.5 rounded bg-[var(--discord-accent)] hover:bg-[#4752c4] text-white"
          >
            Sign in with Discord
          </button>
        )}

        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          title={COPY.settings}
          aria-label={COPY.settings}
          className="p-1.5 rounded text-[var(--discord-muted)] hover:text-white hover:bg-[var(--discord-hover)]"
        >
          <Settings className="w-4 h-4" />
        </button>
      </div>

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
      />
    </>
  );
}
