/**
 * The visitor's address, for per-IP rate limits.
 *
 * All traffic reaches the app through Caddy, which puts the real peer address
 * LAST in X-Forwarded-For. Anything left of it came from the client and can be
 * forged, so only the rightmost entry is used (same rule as isLocalRequest in
 * localAccess.ts). Without the header every request shares one bucket.
 */
export function clientIp(req: { headers: Headers }): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const hops = forwarded
      .split(",")
      .map((h) => h.trim())
      .filter(Boolean);
    if (hops.length > 0) return hops[hops.length - 1];
  }
  return "unknown";
}
