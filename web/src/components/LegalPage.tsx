import Link from "next/link";
import type { ReactNode } from "react";

/**
 * Shared chrome for the legal pages (Terms of Service / Privacy Policy).
 * Deliberately standalone: these pages are reachable by direct URL but are
 * not linked from the reader chrome.
 */
export function LegalPage({
  title,
  updated,
  children,
}: {
  title: string;
  updated?: string;
  children: ReactNode;
}) {
  return (
    <main className="min-h-screen bg-[var(--discord-bg)] text-[var(--discord-text)]">
      <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
        <header className="mb-10">
          <p className="text-sm text-[var(--discord-muted)]">
            <Link
              href="/"
              className="hover:text-[var(--discord-text)]"
            >
              ← Back to the archive
            </Link>
          </p>
          <h1 className="mt-4 text-3xl font-bold text-[var(--discord-text-strong)]">
            {title}
          </h1>
          {updated ? (
            <p className="mt-2 text-sm text-[var(--discord-muted)]">
              Last updated: {updated}
            </p>
          ) : null}
        </header>
        <div className="space-y-8">{children}</div>
      </div>
    </main>
  );
}

export function LegalSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section>
      <h2 className="mb-3 text-xl font-semibold text-[var(--discord-text-strong)]">
        {title}
      </h2>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

export function LegalP({ children }: { children: ReactNode }) {
  return <p className="leading-relaxed">{children}</p>;
}

export function LegalList({ items }: { items: ReactNode[] }) {
  return (
    <ul className="list-disc space-y-2 pl-6 leading-relaxed">
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  );
}
