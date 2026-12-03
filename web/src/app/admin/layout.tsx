import { getSessionUser, resolveLiveRole } from "@/lib/auth";
import { CAPABILITY_IDS, loadCapabilityMatrix, type CapabilityId } from "@/lib/capabilities";
import { prisma } from "@/lib/db";
import { AdminNav } from "@/components/admin/AdminNav";

export const dynamic = "force-dynamic";

/**
 * Admin shell: the grouped rail beside every admin page. Each page still
 * gates itself (requireCapability); the rail only decides which links to show.
 * Signed-out or unprivileged visitors get the page alone (sign-in / denied).
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  const role = user ? await resolveLiveRole(user.discordId, user.role) : null;
  if (!user || !role) return <>{children}</>;

  const isAdmin = role === "ADMINISTRATOR";
  const matrix = isAdmin ? null : await loadCapabilityMatrix(role);
  const allowed: CapabilityId[] = isAdmin
    ? [...CAPABILITY_IDS]
    : CAPABILITY_IDS.filter((c) => c !== "editor" && matrix?.[c]);
  if (!isAdmin && allowed.filter((c) => c !== "message_content").length === 0) {
    return <>{children}</>;
  }

  const runningJobs = await prisma.extractionJob
    .count({ where: { status: "running" } })
    .catch(() => 0);

  return (
    <div className="min-h-dvh flex bg-[var(--discord-bg)]">
      <AdminNav
        allowed={allowed}
        isAdmin={isAdmin}
        userName={user.name}
        runningJobs={runningJobs}
      />
      {children}
    </div>
  );
}
