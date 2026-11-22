import { requireCapability } from "@/lib/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/db";
import { LocalTime } from "@/components/LocalTime";

export default async function JobsPage() {
  const session = await requireCapability("jobs");
  if (!session) redirect("/admin");

  const jobs = await prisma.extractionJob.findMany({
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  return (
    <div className="min-h-screen bg-[var(--discord-bg)] text-[var(--discord-text)]">
      <header className="bg-[var(--discord-sidebar)] border-b border-black/20 px-4 md:px-6 py-3 md:py-4 flex flex-wrap items-center gap-4">
        <Link href="/admin" className="text-[var(--discord-muted)] hover:text-white">← Admin</Link>
        <h1 className="text-lg font-semibold text-white">Extraction Jobs</h1>
      </header>
      <main className="max-w-4xl mx-auto p-4 md:p-6">
        {jobs.length === 0 ? (
          <p className="text-[var(--discord-muted)]">No jobs yet. Run /extract in Discord.</p>
        ) : (
          <div className="bg-[var(--discord-sidebar)] rounded-lg overflow-hidden overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-black/20 text-[var(--discord-muted)]">
                <tr>
                  <th className="text-left p-3">Channel</th>
                  <th className="text-left p-3">Status</th>
                  <th className="text-left p-3">Processed</th>
                  <th className="text-left p-3">Started</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.id} className="border-t border-black/20">
                    <td className="p-3 font-mono text-xs">{j.channelId}</td>
                    <td className="p-3">
                      <span
                        className={
                          j.status === "completed"
                            ? "text-green-400"
                            : j.status === "failed"
                              ? "text-red-400"
                              : j.status === "running"
                                ? "text-yellow-400"
                                : ""
                        }
                      >
                        {j.status}
                      </span>
                    </td>
                    <td className="p-3">{j.processedCount.toLocaleString()}</td>
                    <td className="p-3 text-[var(--discord-muted)]">
                      <LocalTime iso={j.startedAt?.toISOString()} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
}
