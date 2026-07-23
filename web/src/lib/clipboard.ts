/**
 * Clipboard helpers that work on HTTP (non-secure) contexts where
 * navigator.clipboard is often unavailable.
 */

/** Sync fallback via temporary textarea + execCommand. */
function execCopyText(text: string): boolean {
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "0";
    ta.style.left = "0";
    ta.style.width = "1px";
    ta.style.height = "1px";
    ta.style.padding = "0";
    ta.style.border = "none";
    ta.style.outline = "none";
    ta.style.boxShadow = "none";
    ta.style.background = "transparent";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/** Copy plain text; prefers Clipboard API, falls back to execCommand. */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof text !== "string" || text.length === 0) return false;

  // Try modern API first (HTTPS / localhost)
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through
    }
  }

  return execCopyText(text);
}

/**
 * Try to copy image bytes; on CORS/secure-context failure, copy the URL instead.
 * Returns which path succeeded.
 */
export async function copyImageOrUrl(
  url: string
): Promise<"image" | "url" | "fail"> {
  if (!url) return "fail";

  // Attempt binary image copy (needs secure context + CORS-friendly source)
  try {
    if (
      typeof ClipboardItem !== "undefined" &&
      navigator.clipboard?.write
    ) {
      const res = await fetch(url, { mode: "cors" });
      if (res.ok) {
        const blob = await res.blob();
        const type = blob.type || "image/png";
        // ClipboardItem often only accepts image/png
        let itemBlob = blob;
        if (type !== "image/png" && typeof createImageBitmap === "function") {
          try {
            const bmp = await createImageBitmap(blob);
            const canvas = document.createElement("canvas");
            canvas.width = bmp.width;
            canvas.height = bmp.height;
            const ctx = canvas.getContext("2d");
            ctx?.drawImage(bmp, 0, 0);
            itemBlob = await new Promise<Blob>((resolve, reject) => {
              canvas.toBlob(
                (b) => (b ? resolve(b) : reject(new Error("toBlob failed"))),
                "image/png"
              );
            });
          } catch {
            itemBlob = blob;
          }
        }
        await navigator.clipboard.write([
          new ClipboardItem({
            [itemBlob.type || "image/png"]: itemBlob,
          }),
        ]);
        return "image";
      }
    }
  } catch {
    // fall through to URL copy
  }

  const ok = await copyTextToClipboard(url);
  return ok ? "url" : "fail";
}
