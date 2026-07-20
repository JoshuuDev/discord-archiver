import { auth, signIn } from "@/lib/auth";
import Link from "next/link";
import { redirect } from "next/navigation";

export default async function AdminPage() {
  const session = await auth();

  if (!session?.user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--discord-bg)]">
        <div className="bg-[var(--discord-sidebar)] p-8 rounded-lg shadow-xl max-w-md w-full text-center">
          <h1 className="text-xl font-bold text-white mb-4">Admin Tools</h1>
          <p className="text-[var(--discord-muted)] mb-6">
            Sign in with Discord to access extraction, TOC, combine, and user override tools.
          </p>
          <form
            action={async () => {
              "use server";
              await signIn("discord");
            }}
          >
            <button
              type="submit"
              className="w-full bg-[var(--discord-accent)] hover:bg-[#4752c4] text-white font-medium py-2.5 rounded transition"
            >
              Sign in with Discord
            </button>
          </form>
          <Link href="/" className="block mt-4 text-sm text-[var(--discord-muted)] hover:underline">
            ← Back to archive
          </Link>
        </div>
      </div>
    );
  }

  const isAdmin = (session.user as any).isAdmin;
  if (!isAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--discord-bg)]">
        <div className="bg-[var(--discord-sidebar)] p-8 rounded-lg max-w-md text-center">
          <h1 className="text-xl font-bold text-white mb-2">Access denied</h1>
          <p className="text-[var(--discord-muted)] mb-4">
            Your Discord account is not in the admin list.
          </p>
          <Link href="/" className="text-[var(--discord-accent)] hover:underline">
            ← Back to archive
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--discord-bg)] text-[var(--discord-text)]">
      <header className="bg-[var(--discord-sidebar)] border-b border-black/20 px-6 py-4 flex items-center justify-between">
        <h1 className="text-lg font-semibold text-white">Admin Tools</h1>
        <div className="flex items-center gap-4">
          <span className="text-sm text-[var(--discord-muted)]">
            {session.user.name}
          </span>
          <Link href="/" className="text-sm text-[var(--discord-accent)] hover:underline">
            View archive
          </Link>
        </div>
      </header>

      <main className="max-w-4xl mx-auto p-6 space-y-6">
        <div className="grid md:grid-cols-2 gap-4">
          <ToolCard
            title="TOC → Sections"
            description="Paste a table of contents (or point the bot at a TOC channel) to split messages into named sections."
            href="/admin/toc"
          />
          <ToolCard
            title="Combine Channels"
            description="Merge messages from other channels into an origin channel based on the origin’s time range."
            href="/admin/combine"
          />
          <ToolCard
            title="User Overrides"
            description="Change nickname and profile picture for any Discord user (global or per-section)."
            href="/admin/users"
          />
          <ToolCard
            title="Extraction Jobs"
            description="View status of past and running /extract jobs from the bot."
            href="/admin/jobs"
          />
        </div>

        <div className="bg-[var(--discord-sidebar)] rounded-lg p-4 text-sm text-[var(--discord-muted)]">
          <p className="font-medium text-white mb-1">How to extract</p>
          <p>
            In Discord, run <code className="bg-black/30 px-1 rounded">/extract</code> in the
            target channel (guild Server Admin or bot allow-list). Use{" "}
            <code className="bg-black/30 px-1 rounded">force:true</code> to refresh existing
            messages. Progress updates live on the reply message. Attachments
            are stored in MinIO automatically.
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
