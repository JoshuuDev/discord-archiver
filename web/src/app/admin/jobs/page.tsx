import { AdminPage } from "@/components/admin/AdminPage";
import { requireCapability } from "@/lib/auth";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { LocalTime } from "@/components/LocalTime";

export const dynamic = "force-dynamic";

const STATUS: Record<string, { label: string; cls: string }> = {
  running: { label: "Running", cls: "chip chip-accent" },
  pending: { label: "Queued", cls: "chip" },
  completed: { label: "Complete", cls: "chip chip-good" },
  failed: { label: "Failed", cls: "chip chip-bad" },
};

function took(start: Date | null, end: Date | null): string {
  if (!start || !end) return "—";
  const s = Math.max(0, Math.round((end.getTime() - start.getTime()) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

export default async function JobsPage() {
  const session = await requireCapability("jobs");
  if (!session) redirect("/admin");

  const jobs = await prisma.extractionJob.findMany({
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  const channels = await prisma.channel.findMany({
    where: { id: { in: [...new Set(jobs.map((j) => j.channelId))] } },
    select: { id: true, name: true },
  });
  const channelName = new Map(channels.map((c) => [c.id, c.name]));

  return (
    <AdminPage
      title="Extraction jobs"
      group="Archive"
      lede={
        <>
          The last 50 runs of <code className="px-1 rounded bg-[var(--discord-channel)]">/extract</code>.
          Start one from Discord in the channel you want saved; add{" "}
          <code className="px-1 rounded bg-[var(--discord-channel)]">force:true</code> to refresh
          messages already archived.
        </>
      }
    >
      {jobs.length === 0 ? (
        <div className="panel p-8 text-center text-sm text-[var(--discord-muted)]">
          No extractions yet. Run <code className="px-1 rounded bg-[var(--discord-channel)]">/extract</code> in
          a Discord channel and it will appear here.
        </div>
      ) : (
        <div className="panel overflow-x-auto">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">Channel</th>
                <th scope="col">Started</th>
                <th scope="col" className="num">Messages</th>
                <th scope="col" className="num">Took</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((j) => {
                const st = STATUS[j.status] ?? { label: j.status, cls: "chip" };
                const pct =
                  j.status === "running" && j.totalEstimate
                    ? Math.min(100, Math.round((j.processedCount / j.totalEstimate) * 100))
                    : null;
                return (
                  <tr key={j.id}>
                    <td>
                      <b className="text-heading font-semibold">
                        #{channelName.get(j.channelId) ?? j.channelId}
                      </b>
                      {j.error && (
                        <span className="block max-w-[48ch] text-xs text-[var(--discord-bad)]">
                          {j.error.slice(0, 200)}
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap text-[var(--discord-muted)]">
                      <LocalTime iso={(j.startedAt ?? j.createdAt).toISOString()} />
                    </td>
                    <td className="num">
                      {j.processedCount.toLocaleString()}
                      {j.status === "running" && j.totalEstimate
                        ? ` / ${j.totalEstimate.toLocaleString()}`
                        : ""}
                    </td>
                    <td className="num text-[var(--discord-muted)]">
                      {j.status === "running" ? (pct != null ? `${pct}%` : "…") : took(j.startedAt, j.finishedAt)}
                    </td>
                    <td>
                      <span className={st.cls}>
                        {j.status === "running" && <span className="pulse-dot" aria-hidden />}
                        {st.label}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </AdminPage>
  );
}
