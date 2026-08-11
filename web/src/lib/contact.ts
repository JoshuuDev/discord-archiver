import { z } from "zod";

/**
 * Contact form schema.
 *
 * `website` is a honeypot field: invisible to humans, filled by bots. The
 * schema ACCEPTS it (so bots get a normal response) and `isSpam` decides
 * whether to silently drop the message.
 */
export const contactSchema = z.object({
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

/** Pure: build the Resend API request body (testable without the network). */
export function buildResendPayload(
  input: ContactInput,
  config: ContactConfig
): {
  from: string;
  to: string;
  reply_to: string;
  subject: string;
  text: string;
} {
  return {
    from: config.from,
    to: config.to,
    reply_to: input.email,
    subject: `Contact form message from ${input.name}`,
    text: `${input.message}\n\n— ${input.name} <${input.email}>`,
  };
}

const RESEND_API = "https://api.resend.com/emails";

/** Send the message via the Resend REST API. Throws on non-2xx. */
export async function sendContactEmail(input: ContactInput): Promise<void> {
  const config = getContactConfig();
  const res = await fetch(RESEND_API, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(buildResendPayload(input, config)),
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
