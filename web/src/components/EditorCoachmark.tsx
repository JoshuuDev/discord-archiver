"use client";
import { withBasePath } from "@/lib/basePath";

import { useEffect, useState } from "react";
import { COPY } from "@/lib/copy";
import {
  readLocalSettings,
  writeLocalSettings,
} from "@/lib/settings";

const KEY = "editorCoachmarkDone";

export function EditorCoachmark() {
  const [step, setStep] = useState(0);
  const [show, setShow] = useState(false);

  useEffect(() => {
    const s = readLocalSettings();
    if (!s.editorCoachmarkDone) setShow(true);
  }, []);

  function finish() {
    const s = readLocalSettings();
    writeLocalSettings({ ...s, [KEY]: true });
    // Also try to sync if signed in
    void fetch(withBasePath("/api/settings"), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        settings: { ...s, [KEY]: true },
      }),
    }).catch(() => {});
    setShow(false);
  }

  if (!show) return null;

  const text = COPY.coachmark[step] || COPY.coachmark[0];
  const last = step >= COPY.coachmark.length - 1;

  return (
    <div className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center bg-black/50 p-3 sm:p-4 safe-pb">
      <div className="w-full max-w-md rounded-xl bg-[var(--discord-sidebar)] border border-[var(--discord-accent)]/40 shadow-2xl p-4 sm:p-5">
        <div className="text-xs font-semibold uppercase tracking-wide text-[var(--discord-accent)] mb-2">
          Editor Mode · Step {step + 1} of {COPY.coachmark.length}
        </div>
        <p className="text-heading text-sm leading-relaxed mb-4">{text}</p>
        <div className="flex justify-between">
          <button
            type="button"
            onClick={finish}
            className="text-xs text-[var(--discord-muted)] hover:text-heading"
          >
            Skip
          </button>
          <button
            type="button"
            onClick={() => {
              if (last) finish();
              else setStep((s) => s + 1);
            }}
            className="text-sm bg-[var(--discord-accent)] hover:bg-[color-mix(in_srgb,var(--discord-accent)_86%,#000)] text-white px-4 py-1.5 rounded"
          >
            {last ? "Got it" : "Next"}
          </button>
        </div>
      </div>
    </div>
  );
}
