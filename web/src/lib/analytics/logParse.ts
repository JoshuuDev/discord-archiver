import { createHmac } from "node:crypto";
import { z } from "zod";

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
  /**
   * True when the request is a Next.js <Link> prefetch
   * (Next-Router-Prefetch: 1). Prefetches are cache-warming RSC requests,
   * not pageviews — one page load fires one per visible link.
   */
  isPrefetch: boolean;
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

/** A parsed Caddy log entry, represented as an open string→value dictionary. */
const caddyRecordSchema = z.record(z.string(), z.unknown());

/** Tolerantly parse one Caddy JSON access-log line; null on garbage/partial lines. */
export function parseCaddyLine(line: string): ParsedLogLine | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    return null;
  }
  const objResult = caddyRecordSchema.safeParse(raw);
  if (!objResult.success) return null;
  const obj = objResult.data;

  // Only completed requests are pageviews; Caddy also logs "NOP" entries
  // (no response served — probes, unmatched TLS, etc.) without a status.
  if (obj.msg !== "handled request") return null;

  const reqResult = caddyRecordSchema.safeParse(obj.request);
  if (!reqResult.success) return null;
  const r = reqResult.data;

  const uriResult = z.string().safeParse(r.uri);
  const uri = uriResult.success ? uriResult.data : "";
  const qIdx = uri.indexOf("?");
  const path = qIdx === -1 ? uri : uri.slice(0, qIdx);

  const headersResult = caddyRecordSchema.safeParse(r.headers ?? {});
  const headers = headersResult.success ? headersResult.data : {};
  const hdr = (name: string): string | null => {
    const v = headers[name];
    if (Array.isArray(v)) {
      const first = v[0];
      const firstResult = first === undefined ? null : z.string().safeParse(first);
      return firstResult !== null && firstResult.success ? firstResult.data : null;
    }
    const strResult = z.string().safeParse(v);
    return strResult.success ? strResult.data : null;
  };

  const tsResult = z.number().safeParse(obj.ts);
  const ts = tsResult.success ? new Date(tsResult.data * 1000) : null;
  if (!ts || Number.isNaN(ts.getTime())) return null;

  const methodResult = z.string().safeParse(r.method);
  const remoteIpResult = z.string().safeParse(r.remote_ip);
  const statusResult = z.number().safeParse(obj.status);
  const durationResult = z.number().safeParse(obj.duration);
  const sizeResult = z.number().safeParse(obj.size);

  return {
    ts,
    method: methodResult.success ? methodResult.data : "",
    uri,
    path,
    query: qIdx === -1 ? "" : uri.slice(qIdx + 1),
    remoteIp: remoteIpResult.success ? remoteIpResult.data : "",
    referer: hdr("Referer"),
    userAgent: hdr("User-Agent"),
    status: statusResult.success ? statusResult.data : 0,
    durationMs: durationResult.success ? durationResult.data * 1000 : null,
    size: sizeResult.success ? sizeResult.data : null,
    isPrefetch: hdr("Next-Router-Prefetch") === "1",
  };
}

const SECTION_RE = /^\/archive\/section\/([^/]+)$/;
const FILES_MSG_RE = /^\/files\/messages\/([^/]+)\//;

/** Map a request path to a route bucket + extractable ids. */
export function classifyPath(path: string): PathClass {
  // Caddy rewrites / → /archive so the public homepage is logged as "/".
  if (path === "/" || path === "/archive" || path === "/archive/") {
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

/**
 * Named, first-match-wins bot rules. The matched rule's name is stored on the
 * PageView row (botName) so the dashboard can break traffic down per bot.
 * Order matters: specific crawlers before generic HTTP-client patterns, so a
 * Googlebot request never falls through to "curl" or a generic rule.
 *
 * Covers: link-preview/embed fetchers, search crawlers, SEO crawlers, AI
 * crawlers, uptime monitors, headless browsers, and HTTP client libraries.
 */
export interface BotRule {
  /** Canonical bot name stored in PageView.botName. */
  name: string;
  /** UA pattern; the first matching rule wins. */
  pattern: RegExp;
}

export const BOT_RULES: BotRule[] = [
  // Link previews / embed fetchers
  { name: "discordbot", pattern: /discordbot/i },
  { name: "facebook", pattern: /facebookexternalhit|facebot|facebookcatalog/i },
  { name: "twitter", pattern: /twitterbot/i },
  { name: "linkedinbot", pattern: /linkedinbot/i },
  { name: "slackbot", pattern: /slackbot/i },
  { name: "telegrambot", pattern: /telegrambot/i },
  { name: "whatsapp", pattern: /whatsapp/i },
  // Search engine crawlers (also caught by published IP ranges — see botIps.ts)
  { name: "googlebot", pattern: /googlebot|google-extended|adsbot-google|mediapartners-google|google-inspectiontool/i },
  { name: "bingbot", pattern: /bingbot|bingpreview/i },
  { name: "duckduckbot", pattern: /duckduckbot/i },
  { name: "baiduspider", pattern: /baiduspider/i },
  { name: "yandexbot", pattern: /yandexbot|yandeximages|yandex\.com\/bots/i },
  { name: "applebot", pattern: /applebot/i },
  { name: "naverbot", pattern: /naverbot/i },
  { name: "seznambot", pattern: /seznambot|seznam/i },
  { name: "sogou", pattern: /sogou/i },
  // SEO / analytics crawlers
  { name: "semrushbot", pattern: /semrushbot/i },
  { name: "ahrefsbot", pattern: /ahrefsbot/i },
  { name: "bytespider", pattern: /bytespider/i },
  { name: "petalbot", pattern: /petalbot/i },
  { name: "exabot", pattern: /exabot/i },
  { name: "ia_archiver", pattern: /ia_archiver|archive\.org_bot/i },
  { name: "mj12bot", pattern: /mj12bot/i },
  { name: "dotbot", pattern: /dotbot/i },
  // AI crawlers & assistants
  { name: "gptbot", pattern: /gptbot/i },
  { name: "openai", pattern: /oai-searchbot|chatgpt-user|openai-externalagent/i },
  { name: "claude", pattern: /claudebot|claude-search|anthropic-ai/i },
  { name: "perplexitybot", pattern: /perplexitybot|perplexity-ai/i },
  { name: "ccbot", pattern: /ccbot|commoncrawl/i },
  { name: "amazonbot", pattern: /amazonbot/i },
  { name: "meta", pattern: /meta-externalagent|meta-external-fetcher|imagesiftbot/i },
  { name: "diffbot", pattern: /diffbot/i },
  { name: "omgili", pattern: /omgili/i },
  { name: "ai2bot", pattern: /ai2bot|s2bot/i },
  { name: "cohere", pattern: /cohere-ai/i },
  { name: "youbot", pattern: /youbot/i },
  // Uptime / monitoring
  { name: "pingdom", pattern: /pingdom/i },
  { name: "uptimerobot", pattern: /uptimerobot/i },
  { name: "statuscake", pattern: /statuscake/i },
  // Headless browsers / automation frameworks
  { name: "headless", pattern: /headlesschrome|headless|phantomjs|puppeteer|playwright|selenium/i },
  // HTTP client libraries / scripts
  { name: "python-requests", pattern: /python-requests|python-urllib|aiohttp|httpx/i },
  { name: "go-http-client", pattern: /go-http-client/i },
  { name: "node-fetch", pattern: /node-fetch|axios|okhttp|jsoup/i },
  { name: "curl", pattern: /curl\//i },
  { name: "wget", pattern: /wget\//i },
  { name: "java", pattern: /^java\//i },
  { name: "httpclient", pattern: /apache-httpclient|libwww|lwp-request/i },
];

/** Name of the bot whose UA pattern matches, or null for human-looking UAs. */
export function matchBotUa(userAgent: string | null): string | null {
  if (!userAgent) return null;
  for (const rule of BOT_RULES) {
    if (rule.pattern.test(userAgent)) return rule.name;
  }
  return null;
}

/**
 * A request counts as a bot when the UA matches a known bot rule OR is
 * missing/empty — real browsers always send a UA; a missing one is a script.
 */
export function isBotUa(userAgent: string | null): boolean {
  if (!userAgent) return true;
  return matchBotUa(userAgent) !== null;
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
