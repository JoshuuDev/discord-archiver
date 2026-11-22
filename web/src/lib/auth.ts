import NextAuth, { type Session } from "next-auth";
import Discord from "next-auth/providers/discord";
import { redirect } from "next/navigation";
import type { AppRole } from "@prisma/client";
import { prisma } from "@/lib/db";
import { AUTH_BASE_PATH, BASE_PATH } from "@/lib/basePath";
import { isLocalAdminGranted, isLocalRequest } from "@/lib/localAccess";
import {
  canAccessAdmin,
  hasMinRole,
  isEnvAdmin,
  type SessionRole,
} from "@/lib/roles";
import {
  loadCapabilityMatrix,
  roleAllows,
  roleHasAdminPanel,
  type CapabilityId,
} from "@/lib/capabilities";

export type { SessionRole };

declare module "next-auth" {
  interface Session {
    user: {
      name?: string | null;
      email?: string | null;
      image?: string | null;
      discordId?: string;
      role?: SessionRole;
      username?: string | null;
    };
  }
}

function bannerUrlFromProfile(profile: {
  id?: string;
  banner?: string | null;
}): string | null {
  const id = profile.id;
  const banner = profile.banner;
  if (!id || !banner) return null;
  const ext = banner.startsWith("a_") ? "gif" : "png";
  return `https://cdn.discordapp.com/banners/${id}/${banner}.${ext}?size=512`;
}

function avatarUrlFromProfile(profile: {
  id?: string;
  avatar?: string | null;
  image_url?: string;
}): string | null {
  if (profile.image_url) return profile.image_url;
  if (!profile.id) return null;
  if (profile.avatar) {
    const ext = profile.avatar.startsWith("a_") ? "gif" : "png";
    return `https://cdn.discordapp.com/avatars/${profile.id}/${profile.avatar}.${ext}?size=128`;
  }
  try {
    const idx = Number(BigInt(profile.id) % BigInt(6));
    return `https://cdn.discordapp.com/embed/avatars/${idx}.png`;
  } catch {
    return null;
  }
}

/**
 * Upsert AppUser on Discord sign-in.
 * - ADMIN_USER_IDS → force ADMINISTRATOR
 * - First sign-in + active RolePreset → apply preset
 * - Else keep existing role / default USER
 */
export async function upsertAppUserFromDiscord(profile: {
  id: string;
  username?: string | null;
  global_name?: string | null;
  displayName?: string | null;
  avatar?: string | null;
  banner?: string | null;
  image_url?: string;
}): Promise<{ role: AppRole; settings: unknown }> {
  const discordId = String(profile.id);
  const username = profile.username || "unknown";
  const displayName =
    profile.global_name || profile.displayName || profile.username || null;
  const avatarUrl = avatarUrlFromProfile(profile);
  const bannerUrl = bannerUrlFromProfile(profile);

  const existing = await prisma.appUser.findUnique({ where: { id: discordId } });
  let role: AppRole = existing?.role ?? "USER";

  if (isEnvAdmin(discordId)) {
    role = "ADMINISTRATOR";
  } else if (!existing) {
    const preset = await prisma.rolePreset.findFirst({
      where: {
        discordUserId: discordId,
        revokedAt: null,
        consumedAt: null,
      },
    });
    if (preset) {
      role = preset.role;
      await prisma.rolePreset.update({
        where: { id: preset.id },
        data: { consumedAt: new Date() },
      });
      await prisma.roleChangeLog.create({
        data: {
          targetId: discordId,
          fromRole: null,
          toRole: role,
          actorId: "system:preset",
          reason: `Applied preset ${preset.id}`,
        },
      });
    }
  }

  const now = new Date();
  if (existing) {
    const updated = await prisma.appUser.update({
      where: { id: discordId },
      data: {
        username,
        displayName,
        avatarUrl,
        bannerUrl,
        role,
        lastSignInAt: now,
      },
    });
    if (existing.role !== role) {
      await prisma.roleChangeLog.create({
        data: {
          targetId: discordId,
          fromRole: existing.role,
          toRole: role,
          actorId: "system:env-admin",
          reason: "Role forced by ADMIN_USER_IDS or system",
        },
      });
    }
    return { role: updated.role, settings: updated.settings };
  }

  const created = await prisma.appUser.create({
    data: {
      id: discordId,
      username,
      displayName,
      avatarUrl,
      bannerUrl,
      role,
      firstSignInAt: now,
      lastSignInAt: now,
    },
  });
  return { role: created.role, settings: created.settings };
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  // Explicit: do NOT let AUTH_URL pathname (/archive) become basePath alone.
  // That caused UnknownAction ("Cannot parse action at /api/auth/session").
  basePath: AUTH_BASE_PATH,
  trustHost: true,
  providers: [
    Discord({
      clientId: process.env.DISCORD_CLIENT_ID,
      clientSecret: process.env.DISCORD_CLIENT_SECRET,
      authorization: {
        url: "https://discord.com/api/oauth2/authorize",
        params: { scope: "identify" },
      },
    }),
  ],
  callbacks: {
    async jwt({ token, profile, trigger }) {
      if (profile && profile.id) {
        // SAFETY: Discord's OAuth profile always carries `id` plus optional
        // display fields; every read below is optional-chained or fallbacked.
        const p = profile as {
          id: string;
          username?: string;
          global_name?: string | null;
          avatar?: string | null;
          banner?: string | null;
          image_url?: string;
        };
        try {
          const { role } = await upsertAppUserFromDiscord(p);
          token.discordId = String(p.id);
          token.role = role;
          token.username = p.username ?? null;
          token.isAdmin = canAccessAdmin(role);
        } catch (err) {
          console.error("[auth] upsertAppUser failed", err);
          token.discordId = String(p.id);
          token.role = isEnvAdmin(String(p.id)) ? "ADMINISTRATOR" : "USER";
          // SAFETY: role was just assigned the ADMINISTRATOR/USER fallback,
          // both valid AppRole values.
          token.isAdmin = canAccessAdmin(token.role as AppRole);
        }
      } else if (trigger === "update" && token.discordId) {
        try {
          const user = await prisma.appUser.findUnique({
            where: { id: String(token.discordId) },
            select: { role: true },
          });
          if (user) {
            token.role = user.role;
            token.isAdmin = canAccessAdmin(user.role);
          }
        } catch {
          // keep existing token
        }
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        // SAFETY: discordId/role/username on the token are written by the jwt
        // callback from String(p.id), the DB AppRole enum, and p.username, so
        // the casts only bridge next-auth's string-typed token fields.
        session.user.discordId = token.discordId as string | undefined;
        // SAFETY: token.role is written from the DB AppRole enum (or the
        // ADMINISTRATOR/USER fallback) in the jwt callback.
        let role = (token.role as SessionRole) ?? null;
        // Backward-compat: older tokens only had isAdmin
        if (!role && token.isAdmin) role = "ADMINISTRATOR";
        if (!role && token.discordId && isEnvAdmin(String(token.discordId))) {
          role = "ADMINISTRATOR";
        }
        session.user.role = role;
        // SAFETY: username is written from p.username in the jwt callback,
        // whose value is string, null, or absent.
        session.user.username = (token.username as string | null) ?? null;
        // SAFETY: next-auth's Session user type doesn't declare isAdmin; the
        // property is additive and read only via optional access elsewhere.
        (session.user as { isAdmin?: boolean }).isAdmin = canAccessAdmin(role);
      }
      return session;
    },
  },
  pages: {
    // Next.js basePath is applied by the app for these app routes.
    // Auth.js receives absolute public paths for custom pages.
    signIn: BASE_PATH || "/",
    error: BASE_PATH || "/",
  },
  secret: process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET,
});

export async function getSessionUser() {
  const session = await auth();
  if (!session?.user?.discordId) return null;
  return {
    session,
    discordId: session.user.discordId,
    // SAFETY: session.user.role is set from the DB AppRole enum in the
    // session callback (or the ADMINISTRATOR fallback above).
    role: (session.user.role as SessionRole) ?? null,
    name: session.user.name ?? session.user.username ?? null,
    image: session.user.image ?? null,
  };
}

/** Live role from DB (env admin forced). */
export async function resolveLiveRole(
  discordId: string,
  fallback: SessionRole
): Promise<AppRole | null> {
  if (isEnvAdmin(discordId)) return "ADMINISTRATOR";
  try {
    const row = await prisma.appUser.findUnique({
      where: { id: discordId },
      select: { role: true },
    });
    return row?.role ?? fallback;
  } catch {
    return fallback;
  }
}

/**
 * The role a read path filters content by. Re-reads the DB role like the
 * gates below, so a demoted admin stops seeing hidden messages without
 * signing out; a guest is null.
 */
export async function resolveViewerRole(
  session: Session | null
): Promise<SessionRole> {
  // SAFETY: session.user.role is set from the DB AppRole enum in the session
  // callback (or the ADMINISTRATOR fallback above).
  const role = (session?.user?.role as SessionRole | undefined) ?? null;
  const discordId = session?.user?.discordId;
  return discordId ? resolveLiveRole(discordId, role) : role;
}

/** Require signed-in user with role >= minRole. Re-reads DB role. */
export async function requireRole(minRole: AppRole) {
  const user = await getSessionUser();
  if (!user) return null;

  const role = await resolveLiveRole(user.discordId, user.role);
  if (!role || !hasMinRole(role, minRole)) return null;

  return { ...user, role };
}

/** Admin panel: Administrator, or a role granted any admin-tool capability. */
export async function requireAdmin() {
  const user = await getSessionUser();
  if (!user) {
    if ((await isLocalRequest()) && !(await isLocalAdminGranted())) {
      redirect("/api/admin/local-login");
    }
    return null;
  }
  const role = await resolveLiveRole(user.discordId, user.role);
  if (!role) return null;
  if (role === "ADMINISTRATOR") return { ...user, role };
  const matrix = await loadCapabilityMatrix(role);
  if (roleHasAdminPanel(role, matrix)) return { ...user, role };
  if ((await isLocalRequest()) && !(await isLocalAdminGranted())) {
    redirect("/api/admin/local-login");
  }
  return null;
}

/** Gate a specific admin/editor capability. ADMINISTRATOR always passes. */
export async function requireCapability(capability: CapabilityId) {
  const user = await getSessionUser();
  if (!user) {
    if (capability !== "editor" && (await isLocalRequest()) && !(await isLocalAdminGranted())) {
      redirect("/api/admin/local-login");
    }
    return null;
  }
  const role = await resolveLiveRole(user.discordId, user.role);
  if (!role || !(await roleAllows(role, capability))) return null;
  return { ...user, role };
}

/** Editor Mode: editor capability (Trusted by default). */
export async function requireEditor() {
  return requireCapability("editor");
}
