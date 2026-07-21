"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { RecentEditsPanel } from "./RecentEditsPanel";

export function EditorSectionChrome({ sectionId }: { sectionId: string }) {
  const router = useRouter();
  const [editsOpen, setEditsOpen] = useState(false);

  return (
    <>
      <div className="flex items-center gap-1 flex-shrink-0">
        <button
          type="button"
          onClick={() => setEditsOpen(true)}
          className="text-xs px-2 py-1 rounded text-[var(--discord-muted)] hover:text-white hover:bg-[var(--discord-hover)]"
        >
          Recent Edits
        </button>
        <button
          type="button"
          onClick={() => router.refresh()}
          className="text-xs px-2 py-1 rounded text-[var(--discord-muted)] hover:text-white hover:bg-[var(--discord-hover)]"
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
