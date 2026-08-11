import { createHmac } from "node:crypto";

/**
 * Pure parsing/classification helpers for the Caddy JSON access log.
 * No prisma, no fs — unit-testable in isolation.
 *
 * Real line shape (Caddy 2 default JSON):
 * {"level":"info","ts":1786420816.27,"logger":"http.log.access.log0",
 *  "msg":"handled request","request":{"remote_ip":"1.2.3.4","method":"GET",
 *  "uri":"/archive/section/abc","headers":{"Referer":["..."],"User-Agent":["..."]}},
 *  "duration":0.0107,"size":6955,"status":200}
 */

export interface ParsedLogLine {
  ts: Date;
  method: string;
  /** Full URI as logged, including query string (e.g. "/archive?_rsc=..." ). */
  uri: string;
  /** URI with the query string stripped. */
  path: string;
  query: string;
  remoteIp: string;
  referer: string | null;
  userAgent: string | null;
  status: number;
  durationMs: number | null;
  size: number | null;
}

export type RouteType =
  | "home"
  | "section"
  | "legal"
  | "admin"
  | "editor"
  | "api"
  | "file"
  | "other"
  | "skip";

export interface PathClass {
  routeType: RouteType;
  sectionId: string | null;
  messageId: string | null;
}

/** Tolerantly parse one Caddy JSON access-log line; null on garbage/partial lines. */
export function parseCaddyLine(line: string): ParsedLogLine | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    return null;
  }

  // Only completed requests are pageviews; Caddy also logs "NOP" entries
  // (no response served — probes, unmatched TLS, etc.) without a status.
  if (obj.msg !== "handled request") return null;

  const req = obj.request;
  if (!req || typeof req !== "object") return null;
  const r = req as Record<string, unknown>;

  const uri = typeof r.uri === "string" ? r.uri : "";
  const qIdx = uri.indexOf("?");
  const path = qIdx === -1 ? uri : uri.slice(0, qIdx);

  const headers = (r.headers ?? {}) as Record<string, unknown>;
  const hdr = (name: string): string | null => {
    const v = headers[name];
    if (Array.isArray(v) && v.length > 0 && typeof v[0] === "string") return v[0];
    if (typeof v === "string") return v;
    return null;
  };

  const ts = typeof obj.ts === "number" ? new Date(obj.ts * 1000) : null;
  if (!ts || Number.isNaN(ts.getTime())) return null;

  return {
    ts,
    method: typeof r.method === "string" ? r.method : "",
    uri,
    path,
    query: qIdx === -1 ? "" : uri.slice(qIdx + 1),
    remoteIp: typeof r.remote_ip === "string" ? r.remote_ip : "",
    referer: hdr("Referer"),
    userAgent: hdr("User-Agent"),
    status: typeof obj.status === "number" ? obj.status : 0,
    durationMs: typeof obj.duration === "number" ? obj.duration * 1000 : null,
    size: typeof obj.size === "number" ? obj.size : null,
  };
}

const SECTION_RE = /^\/archive\/section\/([^/]+)$/;
const FILES_MSG_RE = /^\/files\/messages\/([^/]+)\//;

/** Map a request path to a route bucket + extractable ids. */
export function classifyPath(path: string): PathClass {
  if (path === "/archive" || path === "/archive/") {
    return { routeType: "home", sectionId: null, messageId: null };
  }
  const sec = path.match(SECTION_RE);
  if (sec) return { routeType: "section", sectionId: sec[1], messageId: null };
  if (
    path === "/archive/terms" ||
    path === "/archive/privacy" ||
    path === "/archive/contact"
  ) {
    return { routeType: "legal", sectionId: null, messageId: null };
  }
  if (path.startsWith("/archive/admin")) {
    return { routeType: "admin", sectionId: null, messageId: null };
  }
  if (path.startsWith("/archive/editor")) {
    return { routeType: "editor", sectionId: null, messageId: null };
  }
  if (path.startsWith("/archive/api/")) {
    return { routeType: "api", sectionId: null, messageId: null };
  }
  if (path.startsWith("/archive/_next/")) {
    // Static assets — noise, not a pageview.
    return { routeType: "skip", sectionId: null, messageId: null };
  }
  const fm = path.match(FILES_MSG_RE);
  if (fm) return { routeType: "file", sectionId: null, messageId: fm[1] };
  if (path.startsWith("/files/")) {
    return { routeType: "file", sectionId: null, messageId: null };
  }
  return { routeType: "other", sectionId: null, messageId: null };
}

/** Known crawler/bot user agents (Discord embed fetcher, search engines, uptime monitors). */
const BOT_RE =
  /(discordbot|googlebot|bingbot|duckduckbot|baiduspider|yandexbot|facebookexternalhit|facebot|twitterbot|linkedinbot|slackbot|telegrambot|whatsapp|applebot|semrushbot|ahrefsbot|bytespider|petalbot|exabot|ia_archiver|pingdom|uptimerobot|statuscake|headlesschrome|python-requests|go-http-client|curl\/|wget\/)/i;

export function isBotUa(userAgent: string | null): boolean {
  if (!userAgent) return false;
  return BOT_RE.test(userAgent);
}

export type DeviceType = "mobile" | "tablet" | "desktop" | "unknown";

/**
 * Tablet first: iPad UAs are macOS-signed but carry a `Mobile/` token, so the
 * tablet check must win over the mobile one. Android tablets are the
 * `android` token without `mobi`.
 */
const TABLET_RE = /(ipad|tablet|playbook|silk)|android(?!.*mobi)/i;
const MOBILE_RE =
  /mobi|iphone|ipod|blackberry|iemobile|opera m(?:obi|ini)|kindle|windows phone|(?:hpw|web)os/i;

/**
 * Visitor device bucket from the User-Agent. Anything that is not a
 * recognized mobile/tablet signature falls back to "desktop" (bots are
 * filtered separately via isBot); a missing UA is "unknown".
 *
 * Tablet first: iPad UAs are macOS-signed but carry a `Mobile/` token, so the
 * tablet check must win over the mobile one. Android tablets are the
 * `android` token without `mobi`.
 */
export function classifyDeviceType(userAgent: string | null): DeviceType {
  if (!userAgent) return "unknown";
  if (TABLET_RE.test(userAgent)) return "tablet";
  // iPadOS 13+ ships a Mac-signed UA with a Mobile/ token and no "iPad"
  // string (e.g. "Mozilla/5.0 (Macintosh; ...) ... Version/17.4 Mobile/15E148").
  if (/macintosh/i.test(userAgent) && /mobile\//i.test(userAgent)) return "tablet";
  if (MOBILE_RE.test(userAgent)) return "mobile";
  return "desktop";
}

/** Daily-rotating salt: HMAC(secret, "analytics-salt:" + UTC day). */
export function dailySalt(secret: string, date: Date): string {
  const day = date.toISOString().slice(0, 10);
  return createHmac("sha256", secret).update(`analytics-salt:${day}`).digest("hex");
}

/** One-way visitor id: HMAC(ip, dailySalt). Raw IPs never leave the log. */
export function hashIp(ip: string, salt: string): string {
  return createHmac("sha256", salt).update(ip).digest("hex").slice(0, 32);
}
