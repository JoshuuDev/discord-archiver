import type { AppRole } from "@prisma/client";

/** Guest is absence of session — not stored in DB. */
export type SessionRole = AppRole | null;

const RANK = {
  USER: 1,
  TRUSTED: 2,
  DUNGEON_MASTER: 3,
  ADMINISTRATOR: 4,
} satisfies Record<AppRole, number>;

export const APP_ROLES: AppRole[] = [
  "USER",
  "TRUSTED",
  "DUNGEON_MASTER",
  "ADMINISTRATOR",
];

export const ROLE_LABELS = {
  USER: "User",
  TRUSTED: "Trusted",
  DUNGEON_MASTER: "Dungeon Master",
  ADMINISTRATOR: "Administrator",
} satisfies Record<AppRole, string>;

export const ROLE_TOOLTIPS = {
  USER: "Can browse the public archive while signed in.",
  TRUSTED: "Can open Editor Mode and propose archive display edits.",
  DUNGEON_MASTER: "Trusted tools plus Admin Panel (TOC, combine, jobs, roles).",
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
  return hasMinRole(role, "DUNGEON_MASTER");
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
