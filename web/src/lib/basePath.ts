/** Must match `basePath` in next.config.ts */
export const BASE_PATH = "/archive";

/**
 * Prefix an app-absolute path with the Next.js basePath.
 * Use for browser `fetch("/api/...")` and other root-absolute URLs that
 * next/link and next/navigation do not rewrite for you.
 */
export function withBasePath(path: string): string {
  if (!path.startsWith("/")) return path;
  if (path === BASE_PATH || path.startsWith(`${BASE_PATH}/`)) return path;
  return `${BASE_PATH}${path}`;
}
