"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";
import { cn } from "@/lib/utils";

interface ToastItem {
  id: number;
  message: string;
  tone?: "info" | "error" | "success";
}

interface ToastCtx {
  toast: (message: string, tone?: ToastItem["tone"]) => void;
}

const Ctx = createContext<ToastCtx | null>(null);

let nextId = 1;

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const toast = useCallback((message: string, tone: ToastItem["tone"] = "info") => {
    const id = nextId++;
    setItems((prev) => [...prev, { id, message, tone }]);
    window.setTimeout(() => {
      setItems((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const value = useMemo(() => ({ toast }), [toast]);

  return (
    <Ctx.Provider value={value}>
      {children}
      <div
        className="fixed z-[100] flex flex-col gap-2 pointer-events-none left-3 right-3 bottom-[max(1rem,env(safe-area-inset-bottom,0px))] sm:left-auto sm:right-4 sm:bottom-4 sm:max-w-sm"
        aria-live="polite"
      >
        {items.map((t) => (
          <div
            key={t.id}
            className={cn(
              "pointer-events-auto rounded-lg px-4 py-3 text-sm shadow-lg border",
              t.tone === "error" &&
                "bg-[#3f1c1c] border-red-500/40 text-red-100",
              t.tone === "success" &&
                "bg-[#1c3f2a] border-green-500/40 text-green-100",
              (!t.tone || t.tone === "info") &&
                "bg-[var(--discord-sidebar)] border-black/40 text-white"
            )}
          >
            {t.message}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export function useToast() {
  const ctx = useContext(Ctx);
  if (!ctx) {
    return {
      toast: (message: string) => {
        console.info("[toast]", message);
      },
    };
  }
  return ctx;
}
