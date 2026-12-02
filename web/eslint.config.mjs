import { registerHooks } from "node:module";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { defineConfig, globalIgnores } from "eslint/config";

// The project compiles with TypeScript 7, which typescript-eslint (pulled in
// by eslint-config-next) refuses to load. Point its `typescript` imports at
// the TypeScript 6 API from @typescript/typescript6 instead, the side-by-side
// setup the TS 7 release notes recommend. This only affects the lint process.
const ts6Url = pathToFileURL(
  createRequire(import.meta.url).resolve("@typescript/typescript6"),
).href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "typescript") {
      return { url: ts6Url, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { default: nextVitals } = await import("eslint-config-next/core-web-vitals");
const { default: nextTs } = await import("eslint-config-next/typescript");

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
