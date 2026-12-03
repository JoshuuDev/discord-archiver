import Link from "next/link";

/**
 * One admin tool's page: a sticky header (where you are, the page title, its
 * main action) over the tool. The rail lives in admin/layout.tsx.
 */
export function AdminPage({
  title,
  group,
  back,
  lede,
  actions,
  width = "wide",
  children,
}: {
  title: string;
  /** Rail group the page sits in, shown above the title. */
  group?: string | null;
  /** A parent page inside a tool (e.g. Analytics → Users). */
  back?: { href: string; label: string };
  lede?: React.ReactNode;
  actions?: React.ReactNode;
  width?: "wide" | "narrow";
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0 flex-1 bg-[var(--discord-bg)] text-[var(--discord-text)]">
      <header className="sticky top-0 z-30 bg-[var(--discord-bg)] border-b border-[var(--discord-line)] pl-16 pr-4 md:px-7 py-3 md:py-3.5 flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-xs text-[var(--discord-muted)]">
            {back ? (
              <Link href={back.href} className="chrome-focus rounded hover:underline">
                ← {back.label}
              </Link>
            ) : (
              <>Admin{group ? ` / ${group}` : ""}</>
            )}
          </div>
          <h1 className="text-xl font-bold text-heading tracking-[-0.01em] truncate">{title}</h1>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      <main className={width === "narrow" ? "max-w-4xl p-4 md:px-7 md:py-6" : "max-w-6xl p-4 md:px-7 md:py-6"}>
        {lede && <p className="text-sm text-[var(--discord-muted)] mb-5 max-w-[70ch]">{lede}</p>}
        {children}
      </main>
    </div>
  );
}
