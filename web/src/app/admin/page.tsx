import { auth, signIn } from "@/lib/auth";
import Link from "next/link";
import { redirect } from "next/navigation";
import { canAccessAdmin } from "@/lib/roles";
import { isLocalAdminGranted, isLocalRequest } from "@/lib/localAccess";
import type { AppRole } from "@prisma/client";

export default async function AdminPage() {
  const session = await auth();

  if (!session?.user) {
    const local = await isLocalRequest();
    const localGranted = await isLocalAdminGranted();

    // Local testing: auto-grant the Local Admin session on first visit (once
    // per browser). After sign-out the granted cookie persists, so the Discord
    // sign-in below stays testable from local connections too.
    if (local && !localGranted) {
      redirect(`/api/admin/local-login?next=${encodeURIComponent("/archive/admin")}`);
    }

    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--discord-bg)]">
        <div className="bg-[var(--discord-sidebar)] p-8 rounded-lg shadow-xl max-w-md w-full text-center">
          <h1 className="text-xl font-bold text-white mb-4">Admin Tools</h1>
          <p className="text-[var(--discord-muted)] mb-6">
            Sign in with Discord to access extraction, TOC, combine, and role
            tools. You can also sign in from the archive top bar.
          </p>
          <form
            action={async () => {
              "use server";
              await signIn("discord", { redirectTo: "/admin" });
            }}
          >
            <button
              type="submit"
              className="w-full bg-[var(--discord-accent)] hover:bg-[#4752c4] text-white font-medium py-2.5 rounded transition"
            >
              Sign in with Discord
            </button>
          </form>
          {local && (
            <Link
              href="/api/admin/local-login?next=%2Farchive%2Fadmin"
              className="block mt-4 text-sm text-[var(--discord-accent)] hover:underline"
            >
              Sign in as Local Admin (this device)
            </Link>
          )}
          <Link
            href="/"
            className="block mt-4 text-sm text-[var(--discord-muted)] hover:underline"
          >
            ← Back to archive
          </Link>
        </div>
      </div>
    );
  }

  const role =
    // SAFETY: session.user.role is set from the DB AppRole enum by the auth
    // session callback; the cast only bridges next-auth's string typing.
    (session.user.role as AppRole | null) ?? null;
  if (!canAccessAdmin(role)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--discord-bg)]">
        <div className="bg-[var(--discord-sidebar)] p-8 rounded-lg max-w-md text-center">
          <h1 className="text-xl font-bold text-white mb-2">Access denied</h1>
          <p className="text-[var(--discord-muted)] mb-4">
            Your role ({role || "none"}) cannot access the Admin Panel.
            Administrator is required.
          </p>
          <Link
            href="/"
            className="text-[var(--discord-accent)] hover:underline"
          >
            ← Back to archive
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--discord-bg)] text-[var(--discord-text)]">
      <header className="bg-[var(--discord-sidebar)] border-b border-black/20 px-4 md:px-6 py-3 md:py-4 flex flex-wrap items-center justify-between">
        <h1 className="text-lg font-semibold text-white">Admin Tools</h1>
        <div className="flex items-center gap-3 sm:gap-4">
          <span className="text-sm text-[var(--discord-muted)] truncate max-w-[8rem] sm:max-w-none">
            {session.user.name}
          </span>
          <Link
            href="/"
            className="text-sm text-[var(--discord-accent)] hover:underline"
          >
            View archive
          </Link>
        </div>
      </header>

      <main className="max-w-4xl mx-auto p-4 md:p-6 space-y-6">
        <div className="grid md:grid-cols-2 gap-4">
          <ToolCard
            title="Members & roles"
            description="Signed-in users, role assignment, and presets for Discord IDs that have not signed in yet."
            href="/admin/members"
          />
          <ToolCard
            title="TOC → Sections"
            description="Paste a table of contents to split messages into named sections."
            href="/admin/toc"
          />
          <ToolCard
            title="Section Editor"
            description="Rename, reorder, or delete sections. Refresh message assignments after re-extract."
            href="/admin/sections"
          />
          <ToolCard
            title="Chapter Editor"
            description="Add chapters for the reader dropdown and assign exclusive section sets (filter by guild)."
            href="/admin/chapters"
          />
          <ToolCard
            title="Combine Channels"
            description="Merge messages from other channels into an origin channel based on the origin’s time range."
            href="/admin/combine"
          />
          <ToolCard
            title="Character Presets"
            description="Create reusable character names and profile pictures for Editor Mode (Edit Character / Separate Character)."
            href="/admin/character-presets"
          />
          <ToolCard
            title="User Overrides (legacy)"
            description="Legacy nickname/avatar tool. Prefer Editor Mode → Edit Character for new overrides."
            href="/admin/users"
          />
          <ToolCard
            title="Extraction Jobs"
            description="View status of past and running /extract jobs from the bot."
            href="/admin/jobs"
          />
          <ToolCard
            title="Analytics"
            description="Traffic, referrers, and search analytics from first-party logs."
            href="/admin/analytics"
          />
          <ToolCard
            title="Permissions"
            description="Choose what each existing role can do. Administrator always keeps everything."
            href="/admin/permissions"
          />
        </div>

        <div className="bg-[var(--discord-sidebar)] rounded-lg p-4 text-sm text-[var(--discord-muted)]">
          <p className="font-medium text-white mb-1">How to extract</p>
          <p>
            In Discord, run{" "}
            <code className="bg-black/30 px-1 rounded">/extract</code> in the
            target channel (guild Server Admin or bot allow-list). Use{" "}
            <code className="bg-black/30 px-1 rounded">force:true</code> to
            refresh existing messages. Speaker display edits live in{" "}
            <strong className="text-white">Editor Mode</strong> (Trusted+).
          </p>
        </div>
      </main>
    </div>
  );
}

function ToolCard({
  title,
  description,
  href,
}: {
  title: string;
  description: string;
  href: string;
}) {
  return (
    <Link
      href={href}
      className="block bg-[var(--discord-sidebar)] hover:bg-[var(--discord-hover)] rounded-lg p-5 transition border border-transparent hover:border-[var(--discord-accent)]/40"
    >
      <h2 className="font-semibold text-white mb-1">{title}</h2>
      <p className="text-sm text-[var(--discord-muted)]">{description}</p>
    </Link>
  );
}
