"use client";

import { useEffect, useRef, useState } from "react";
import { CircleHelp } from "lucide-react";

const FAQ_ITEMS: { title: string; body: string }[] = [
  {
    title: "Section sidebar",
    body: "Lists chapters and sections in the archive. Hide it with the collapse control on the sidebar header, or from Settings. On phones, open it with the menu button.",
  },
  {
    title: "Search",
    body: "Find messages across the archive (or the current section context when opened from a section). Results open in a sidebar and are shown exactly as they appear in the reader — images, video, files and embeds included — 25 per page, with Prev/Next at the bottom. The Sort button orders them newest first, oldest first, or by most reactions. Clicking a result jumps to that message and keeps the results open. Supports Discord-style filters: from:, mentions:, has: (link, embed, file, image, video, sound, sticker, poll), before:/after:/during: (dates), in: (channel), character: (preset), sort:. Free text matches message text and attachment filenames. from:, mentions: and character: take a username, display name or id — write an underscore instead of a space (from:Alice_Angel). Only messages saved into a session are searchable.",
  },
  {
    title: "Editor Mode",
    body: "Trusted users can open Editor Mode to change display names and split characters. Archive source messages stay intact; edits are overlays.",
  },
  {
    title: "Settings",
    body: "Account preferences: timestamps, sidebar, code-block language labels, themes, desktop layouts, and personal character presets.",
  },
  {
    title: "Message menus",
    body: "In Editor Mode, right-click a message (or use ⋯) for character tools. Turn on Settings → Developer options for Discord link/ID and profile copy actions (hidden by default). Admins can also hide or edit message content.",
  },
  {
    title: "Images",
    body: "Click an image to inspect it larger, with filename, date, resolution, and size. Click outside to close.",
  },
];

export function ArchiveFaq() {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (rootRef.current && !(e.target instanceof Node && rootRef.current.contains(e.target))) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="relative flex-shrink-0" ref={rootRef}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="FAQ — what each tool does"
        aria-label="FAQ — what each tool does"
        className="inline-flex items-center justify-center min-w-11 min-h-11 md:min-w-0 md:min-h-0 md:p-1.5 rounded-md text-[var(--discord-muted)] hover:text-heading hover:bg-[var(--discord-hover)] chrome-focus"
      >
        <CircleHelp className="w-5 h-5 md:w-4 md:h-4" aria-hidden />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Archive tools FAQ"
          className="absolute right-0 top-full mt-1 z-50 w-[min(22rem,calc(100vw-1.5rem))] max-h-[min(70dvh,28rem)] overflow-y-auto rounded-lg bg-[var(--discord-raise)] border border-[var(--discord-line)] shadow-2xl p-3 text-sm"
        >
          <h3 className="text-heading font-semibold text-sm mb-2 px-1">
            What do these tools do?
          </h3>
          <ul className="space-y-3">
            {FAQ_ITEMS.map((item) => (
              <li key={item.title} className="px-1">
                <div className="text-heading font-medium text-xs mb-0.5">
                  {item.title}
                </div>
                <p className="text-[var(--discord-muted)] text-xs leading-relaxed">
                  {item.body}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
