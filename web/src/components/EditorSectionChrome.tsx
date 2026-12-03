"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { RecentEditsPanel } from "./RecentEditsPanel";

export function EditorSectionChrome({ sectionId }: { sectionId: string }) {
  const router = useRouter();
  const [editsOpen, setEditsOpen] = useState(false);

  return (
    <>
      <div className="flex items-center gap-0.5 sm:gap-1 flex-shrink-0">
        <button
          type="button"
          onClick={() => setEditsOpen(true)}
          className="text-xs px-2 py-2 sm:py-1 min-h-10 sm:min-h-0 rounded text-[var(--discord-muted)] hover:text-heading hover:bg-[var(--discord-hover)] chrome-focus"
        >
          <span className="sm:hidden">Edits</span>
          <span className="hidden sm:inline">Recent Edits</span>
        </button>
        <button
          type="button"
          onClick={() => router.refresh()}
          className="text-xs px-2 py-2 sm:py-1 min-h-10 sm:min-h-0 rounded text-[var(--discord-muted)] hover:text-heading hover:bg-[var(--discord-hover)] chrome-focus"
          title="Reload messages and overlay"
        >
          Refresh
        </button>
      </div>

      <RecentEditsPanel
        open={editsOpen}
        sectionId={sectionId}
        onClose={() => setEditsOpen(false)}
        onReverted={() => router.refresh()}
      />
    </>
  );
}
