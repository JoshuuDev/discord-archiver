/** Must match `basePath` in next.config.ts */
export const BASE_PATH = "/archive";

/** Auth.js / SessionProvider path including Next.js basePath */
export const AUTH_BASE_PATH = `${BASE_PATH}/api/auth`;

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
