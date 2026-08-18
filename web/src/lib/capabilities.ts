import type { AppRole } from "@prisma/client";
import { prisma } from "@/lib/db";

export const CAPABILITIES = [
  { id: "editor", label: "Editor Mode" },
  { id: "toc", label: "TOC → Sections" },
  { id: "sections", label: "Section editor" },
  { id: "chapters", label: "Chapter editor" },
  { id: "combine", label: "Combine channels" },
  { id: "presets", label: "Character presets" },
  { id: "users", label: "User overrides" },
  { id: "jobs", label: "Extraction jobs" },
  { id: "analytics", label: "Analytics" },
  { id: "roles", label: "Members & roles" },
  { id: "permissions", label: "Permissions manager" },
  { id: "message_content", label: "Hide / edit message text" },
] as const;

export type CapabilityId = (typeof CAPABILITIES)[number]["id"];

export const CAPABILITY_IDS = CAPABILITIES.map((c) => c.id);

const ALL_ON = Object.fromEntries(
  CAPABILITY_IDS.map((id) => [id, true])
) as Record<CapabilityId, boolean>;

const ALL_OFF = Object.fromEntries(
  CAPABILITY_IDS.map((id) => [id, false])
) as Record<CapabilityId, boolean>;

/** Built-in defaults — match pre-manager behavior. ADMINISTRATOR is always all-on. */
export const DEFAULT_CAPABILITIES: Record<AppRole, Record<CapabilityId, boolean>> = {
  USER: { ...ALL_OFF },
  TRUSTED: { ...ALL_OFF, editor: true },
  ADMINISTRATOR: { ...ALL_ON },
};

export function defaultAllows(role: AppRole, capability: CapabilityId): boolean {
  if (role === "ADMINISTRATOR") return true;
  return DEFAULT_CAPABILITIES[role][capability] ?? false;
}

export function mergeCapabilityMatrix(
  role: AppRole,
  overrides: Iterable<{ capability: string; allowed: boolean }>
): Record<CapabilityId, boolean> {
  const next = { ...DEFAULT_CAPABILITIES[role] };
  if (role === "ADMINISTRATOR") return { ...ALL_ON };
  for (const row of overrides) {
    if ((CAPABILITY_IDS as string[]).includes(row.capability)) {
      next[row.capability as CapabilityId] = row.allowed;
    }
  }
  return next;
}

export function roleHasAdminPanel(
  role: AppRole,
  matrix: Record<CapabilityId, boolean>
): boolean {
  if (role === "ADMINISTRATOR") return true;
  return CAPABILITY_IDS.some((id) => id !== "editor" && matrix[id]);
}

export async function loadCapabilityMatrix(
  role: AppRole
): Promise<Record<CapabilityId, boolean>> {
  if (role === "ADMINISTRATOR") return { ...ALL_ON };
  try {
    const rows = await prisma.roleCapability.findMany({
      where: { role },
      select: { capability: true, allowed: true },
    });
    return mergeCapabilityMatrix(role, rows);
  } catch {
    return { ...DEFAULT_CAPABILITIES[role] };
  }
}

export async function roleAllows(
  role: AppRole | null,
  capability: CapabilityId
): Promise<boolean> {
  if (!role) return false;
  if (role === "ADMINISTRATOR") return true;
  const matrix = await loadCapabilityMatrix(role);
  return matrix[capability] ?? false;
}
