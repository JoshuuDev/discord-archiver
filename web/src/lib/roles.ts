import type { AppRole } from "@prisma/client";

/** Guest is absence of session — not stored in DB. */
export type SessionRole = AppRole | null;

const RANK = {
  USER: 1,
  TRUSTED: 2,
  ADMINISTRATOR: 3,
} satisfies Record<AppRole, number>;

export const APP_ROLES: AppRole[] = [
  "USER",
  "TRUSTED",
  "ADMINISTRATOR",
];

export const ROLE_LABELS = {
  USER: "User",
  TRUSTED: "Trusted",
  ADMINISTRATOR: "Administrator",
} satisfies Record<AppRole, string>;

export const ROLE_TOOLTIPS = {
  USER: "Can browse the public archive while signed in.",
  TRUSTED: "Can open Editor Mode and propose archive display edits.",
  ADMINISTRATOR:
    "Full admin access; also assigned automatically from server config.",
} satisfies Record<AppRole, string>;

export function roleRank(role: SessionRole): number {
  if (!role) return 0;
  return RANK[role] ?? 0;
}

export function hasMinRole(role: SessionRole, min: AppRole): boolean {
  return roleRank(role) >= RANK[min];
}

export function canAccessAdmin(role: SessionRole): boolean {
  return hasMinRole(role, "ADMINISTRATOR");
}

export function canAccessEditor(role: SessionRole): boolean {
  return hasMinRole(role, "TRUSTED");
}

export function parseAppRole(value: string): AppRole | null {
  return APP_ROLES.find((role) => role === value) ?? null;
}

export function adminUserIdsFromEnv(): string[] {
  return (process.env.ADMIN_USER_IDS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function isEnvAdmin(discordId: string): boolean {
  return adminUserIdsFromEnv().includes(discordId);
}
