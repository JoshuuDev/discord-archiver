/**
 * Unit tests for shipped clipboard helpers (execCommand path via mock).
 */
import { copyTextToClipboard } from "./clipboard";

let passed = 0;
let failed = 0;

function assert(cond: boolean, msg: string) {
  if (cond) {
    passed++;
    console.log(`  ✓ ${msg}`);
  } else {
    failed++;
    console.error(`  ✗ ${msg}`);
  }
}

console.log("clipboard");

// Empty string fails
{
  // Minimal DOM stubs for node/tsx without full browser
  const g = globalThis as unknown as {
    document?: Document;
    navigator?: Navigator;
  };

  if (typeof g.document === "undefined") {
    // jsdom-free: test pure empty path only when DOM missing
    // We only assert empty input rejects without DOM
    void (async () => {
      const ok = await copyTextToClipboard("");
      assert(ok === false, "empty string returns false");
      console.log(`\nclipboard: ${passed} passed, ${failed} failed`);
      if (failed > 0) process.exit(1);
    })();
  } else {
    void (async () => {
      const okEmpty = await copyTextToClipboard("");
      assert(okEmpty === false, "empty string returns false");

      // If clipboard API exists, mock it
      const nav = g.navigator as Navigator & {
        clipboard?: { writeText: (t: string) => Promise<void> };
      };
      let written = "";
      const orig = nav.clipboard;
      Object.defineProperty(nav, "clipboard", {
        configurable: true,
        value: {
          writeText: async (t: string) => {
            written = t;
          },
        },
      });
      const ok = await copyTextToClipboard("hello-id-123");
      assert(ok === true, "writeText path succeeds");
      assert(written === "hello-id-123", "wrote expected text");
      Object.defineProperty(nav, "clipboard", {
        configurable: true,
        value: orig,
      });

      console.log(`\nclipboard: ${passed} passed, ${failed} failed`);
      if (failed > 0) process.exit(1);
    })();
  }
}
