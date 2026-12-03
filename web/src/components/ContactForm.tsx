"use client";

import { useState, type FormEvent } from "react";
import { z } from "zod";
import { signIn, useSession } from "next-auth/react";
import { withBasePath } from "@/lib/basePath";
import {
  CONTACT_TYPE_LABELS,
  CONTACT_TYPES,
  requiresLogin,
  type ContactType,
} from "@/lib/contact";

const contactErrorSchema = z.object({ error: z.string().optional() });
const contactTypeSchema = z.enum(CONTACT_TYPES);

const inputClass =
  "w-full rounded-md bg-[var(--discord-channel)] border border-[var(--discord-line)] text-sm p-3 focus:outline-none focus:border-[var(--discord-accent)]";

type Status = "idle" | "sending" | "sent" | "error";

export function ContactForm() {
  const { data: session, status: sessionStatus } = useSession();
  const signedIn = !!session?.user?.discordId;

  const [type, setType] = useState<ContactType>("general");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  // Honeypot: hidden from humans, bots fill it and get silently dropped.
  const [website, setWebsite] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string | null>(null);

  const needsLogin = requiresLogin(type) && !signedIn;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (needsLogin || status === "sending") return;
    setStatus("sending");
    setError(null);
    try {
      const res = await fetch(withBasePath("/api/contact"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type, name, email, message, website }),
      });
      const raw = await res.json().catch(() => null);
      const parsed = contactErrorSchema.safeParse(raw);
      if (!res.ok) {
        setStatus("error");
        setError(
          (parsed.success ? parsed.data.error : undefined) ??
            "Something went wrong. Please try again."
        );
        return;
      }
      setStatus("sent");
    } catch {
      setStatus("error");
      setError("Could not reach the server. Please try again.");
    }
  }

  if (status === "sent") {
    return (
      <div className="space-y-3 rounded-lg border border-[var(--discord-line)] bg-[var(--discord-sidebar)] p-6 text-sm">
        <p className="text-heading text-base font-semibold">Message sent</p>
        <p className="leading-relaxed">
          Thanks{name ? `, ${name}` : ""}! Your message has been delivered to
          the operators. We&apos;ll get back to you if a reply is needed.
        </p>
        <p>
          <a
            href={withBasePath("/")}
            className="text-[#00a8fc] hover:underline"
          >
            ← Back to the archive
          </a>
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {/* Honeypot field — invisible to humans. */}
      <div className="hidden" aria-hidden="true">
        <label htmlFor="contact-website">Website</label>
        <input
          id="contact-website"
          type="text"
          name="website"
          tabIndex={-1}
          autoComplete="off"
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
        />
      </div>

      <div>
        <label
          htmlFor="contact-type"
          className="mb-1 block text-sm text-[var(--discord-muted)]"
        >
          Message type
        </label>
        <select
          id="contact-type"
          value={type}
          onChange={(e) => setType(contactTypeSchema.catch("general").parse(e.target.value))}
          className={inputClass}
        >
          {CONTACT_TYPES.map((t) => (
            <option key={t} value={t}>
              {CONTACT_TYPE_LABELS[t]}
            </option>
          ))}
        </select>
      </div>

      {requiresLogin(type) &&
        (signedIn ? (
          <p className="text-sm text-[var(--discord-muted)]">
            Your Discord identity will be attached to this request so it can
            be acted on.
          </p>
        ) : (
          <div className="space-y-3 rounded-lg border border-[var(--discord-line)] bg-[var(--discord-sidebar)] p-4 text-sm">
            <p className="leading-relaxed">
              You need to sign in with Discord to submit a personal-data
              request, so we can verify your identity.
            </p>
            <button
              type="button"
              onClick={() => signIn("discord", { callbackUrl: "/contact" })}
              disabled={sessionStatus === "loading"}
              className="rounded bg-[var(--discord-accent)] px-3 py-1.5 text-sm font-medium text-white hover:bg-[color-mix(in_srgb,var(--discord-accent)_86%,#000)] disabled:opacity-50"
            >
              Sign in with Discord
            </button>
          </div>
        ))}

      <div>
        <label
          htmlFor="contact-name"
          className="mb-1 block text-sm text-[var(--discord-muted)]"
        >
          Your name
        </label>
        <input
          id="contact-name"
          type="text"
          required
          maxLength={100}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={inputClass}
        />
      </div>

      <div>
        <label
          htmlFor="contact-email"
          className="mb-1 block text-sm text-[var(--discord-muted)]"
        >
          Your email (for replies)
        </label>
        <input
          id="contact-email"
          type="email"
          required
          maxLength={254}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className={inputClass}
        />
      </div>

      <div>
        <label
          htmlFor="contact-message"
          className="mb-1 block text-sm text-[var(--discord-muted)]"
        >
          Message
        </label>
        <textarea
          id="contact-message"
          required
          minLength={10}
          maxLength={5000}
          rows={8}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          className={`${inputClass} resize-y`}
        />
      </div>

      {status === "error" && error && (
        <p className="text-sm text-red-400">{error}</p>
      )}

      <button
        type="submit"
        disabled={status === "sending" || needsLogin}
        className="rounded bg-[var(--discord-accent)] px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
      >
        {status === "sending" ? "Sending…" : "Send message"}
      </button>
    </form>
  );
}
