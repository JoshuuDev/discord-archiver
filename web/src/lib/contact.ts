import { z } from "zod";

/**
 * Contact form message categories. `personal_data_request` and
 * `delete_my_data` require a signed-in Discord session (enforced by the
 * route); the legal categories are flagged URGENT LEGAL REQUEST in the
 * delivered email.
 */
export const CONTACT_TYPES = [
  "general",
  "suggestion",
  "personal_data_request",
  "delete_my_data",
  "dmca_takedown",
  "legal",
] as const;

export type ContactType = (typeof CONTACT_TYPES)[number];

export const CONTACT_TYPE_LABELS = {
  general: "General Message",
  suggestion: "Suggestion",
  personal_data_request: "Request Personal Data",
  delete_my_data: "Delete My Data",
  dmca_takedown: "DMCA Takedown",
  legal: "Legal Request",
} satisfies Record<ContactType, string>;

/** Data-privacy types need the sender's identity — sign-in is required. */
export function requiresLogin(type: ContactType): boolean {
  return type === "personal_data_request" || type === "delete_my_data";
}

/** Legal types get an URGENT LEGAL REQUEST marker in the delivered email. */
export function isLegalType(type: ContactType): boolean {
  return (
    type === "delete_my_data" || type === "dmca_takedown" || type === "legal"
  );
}

/**
 * Contact form schema.
 *
 * `website` is a honeypot field: invisible to humans, filled by bots. The
 * schema ACCEPTS it (so bots get a normal response) and `isSpam` decides
 * whether to silently drop the message.
 */
export const contactSchema = z.object({
  type: z.enum(CONTACT_TYPES).default("general"),
  name: z
    .string()
    .trim()
    .min(1, "Please enter your name.")
    .max(100, "Your name is too long."),
  email: z
    .string()
    .trim()
    .email("Please enter a valid email address.")
    .max(254, "Your email is too long."),
  message: z
    .string()
    .trim()
    .min(10, "Your message is a bit too short.")
    .max(5000, "Your message is too long (5000 characters max)."),
  website: z.string().max(1000).optional().default(""),
});

export type ContactInput = z.infer<typeof contactSchema>;

/** True when the honeypot field was filled in — a bot, drop silently. */
export function isSpam(input: ContactInput): boolean {
  return input.website.length > 0;
}

/** Email subject for a message; legal types are flagged urgent. */
export function subjectFor(type: ContactType, name: string): string {
  const label = CONTACT_TYPE_LABELS[type];
  if (isLegalType(type)) return `[URGENT LEGAL REQUEST] ${label} — ${name}`;
  if (type === "general") return `Contact form message from ${name}`;
  return `[${label}] ${name}`;
}

/** Identity of the signed-in visitor, attached to data-privacy requests. */
export interface SessionIdentity {
  discordId: string;
  username?: string | null;
  name?: string | null;
  email?: string | null;
  role?: string | null;
}

/** Text block with the signed-in visitor's identity (empty when anonymous). */
export function formatIdentity(identity: SessionIdentity | null): string {
  if (!identity) return "";
  return [
    "",
    "--- Signed-in visitor identity ---",
    `Discord ID: ${identity.discordId}`,
    `Username: ${identity.username ?? "—"}`,
    `Display name: ${identity.name ?? "—"}`,
    `Email: ${identity.email ?? "—"}`,
    `Role: ${identity.role ?? "—"}`,
    "---",
    "",
  ].join("\n");
}

export interface ContactConfig {
  apiKey: string;
  to: string;
  from: string;
}

/**
 * Resolve mail config from env. Throws loudly when not configured so a
 * misconfigured form fails at first submit instead of silently dropping
 * messages.
 */
export function getContactConfig(): ContactConfig {
  const apiKey = process.env.CONTACT_MAIL_API_KEY;
  const to = process.env.CONTACT_FORM_TO;
  if (!apiKey || !to) {
    throw new Error(
      "Contact form is not configured: CONTACT_MAIL_API_KEY and CONTACT_FORM_TO must be set."
    );
  }
  // Without a verified domain the provider rejects sending from arbitrary
  // personal addresses; Resend's shared sender is the zero-DNS option.
  return {
    apiKey,
    to,
    from: process.env.CONTACT_FORM_FROM ?? "onboarding@resend.dev",
  };
}

/** Resend API request body. */
export interface ResendPayload {
  from: string;
  to: string;
  reply_to: string;
  subject: string;
  text: string;
}

/** Pure: build the Resend API request body (testable without the network). */
export function buildResendPayload(
  input: ContactInput,
  config: ContactConfig,
  identity: SessionIdentity | null = null
): ResendPayload {
  const header = isLegalType(input.type)
    ? `[URGENT LEGAL REQUEST] Message type: ${CONTACT_TYPE_LABELS[input.type]}`
    : `Message type: ${CONTACT_TYPE_LABELS[input.type]}`;
  return {
    from: config.from,
    to: config.to,
    reply_to: input.email,
    subject: subjectFor(input.type, input.name),
    text: `${header}\n\n${input.message}\n\n— ${input.name} <${input.email}>${formatIdentity(identity)}`,
  };
}

const RESEND_API = "https://api.resend.com/emails";

/** Send the message via the Resend REST API. Throws on non-2xx. */
export async function sendContactEmail(
  input: ContactInput,
  identity: SessionIdentity | null = null
): Promise<void> {
  const config = getContactConfig();
  const res = await fetch(RESEND_API, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(buildResendPayload(input, config, identity)),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Resend API error ${res.status}: ${detail}`);
  }
}

/**
 * Sliding-window rate limiter, in-memory. Valid because the web app is a
 * single long-lived container (no horizontal scaling).
 */
export function createRateLimiter(max: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return {
    /** Returns false when `key` has exceeded `max` hits in the window. */
    allow(key: string): boolean {
      const now = Date.now();
      const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
      if (recent.length >= max) {
        hits.set(key, recent);
        return false;
      }
      recent.push(now);
      hits.set(key, recent);
      return true;
    },
  };
}
