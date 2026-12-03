"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

export interface ContextMenuItem {
  id: string;
  label: string;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

interface Props {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
}

export function MessageContextMenu({ x, y, items, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onDown = (e: MouseEvent) => {
      if (ref.current && !(e.target instanceof Node && ref.current.contains(e.target))) onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown);
    };
  }, [onClose]);

  // Keep menu in viewport
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    let nx = x;
    let ny = y;
    if (rect.right > window.innerWidth - 8) nx = window.innerWidth - rect.width - 8;
    if (rect.bottom > window.innerHeight - 8)
      ny = window.innerHeight - rect.height - 8;
    if (nx < 8) nx = 8;
    if (ny < 8) ny = 8;
    el.style.left = `${nx}px`;
    el.style.top = `${ny}px`;
  }, [x, y]);

  return (
    <div
      ref={ref}
      role="menu"
      className="fixed z-[80] min-w-[200px] py-1.5 rounded-md bg-[var(--discord-raise)] border border-[var(--discord-line)] shadow-xl text-sm"
      style={{ left: x, top: y }}
    >
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          disabled={item.disabled}
          onMouseDown={(e) => {
            // Keep focus/gesture for clipboard; avoid document mousedown race
            e.preventDefault();
            e.stopPropagation();
          }}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (item.disabled) return;
            // Run select first while still in the click gesture
            try {
              item.onSelect();
            } finally {
              onClose();
            }
          }}
          className={cn(
            "w-full text-left px-3 py-1.5 transition-colors",
            item.danger
              ? "text-red-400 hover:bg-red-500/15"
              : "text-[var(--discord-text)] hover:bg-[#2e3035]",
            item.disabled && "opacity-40 cursor-not-allowed"
          )}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
