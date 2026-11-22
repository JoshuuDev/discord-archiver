import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireCapability } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  APP_ROLES,
  isEnvAdmin,
  parseAppRole,
  ROLE_LABELS,
  ROLE_TOOLTIPS,
} from "@/lib/roles";

const membersBodySchema = z
  .object({
    action: z.string().optional(),
    targetId: z.string().optional(),
    role: z.string().optional(),
    confirmDemote: z.boolean().optional(),
    reason: z.string().optional(),
    discordUserId: z.string().optional(),
    note: z.string().optional(),
    id: z.string().optional(),
  })
  .catch({});

/** GET — list signed-in users + presets */
export async function GET(req: NextRequest) {
  const admin = await requireCapability("roles");
  if (!admin) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const q = (req.nextUrl.searchParams.get("q") || "").trim().toLowerCase();

  const users = await prisma.appUser.findMany({
    orderBy: { lastSignInAt: "desc" },
  });

  const presets = await prisma.rolePreset.findMany({
    orderBy: { createdAt: "desc" },
  });

  const filteredUsers = q
    ? users.filter(
        (u) =>
          u.id.includes(q) ||
          u.username.toLowerCase().includes(q) ||
          (u.displayName || "").toLowerCase().includes(q)
      )
    : users;

  const filteredPresets = q
    ? presets.filter((p) => p.discordUserId.includes(q))
    : presets;

  return NextResponse.json({
    roles: APP_ROLES.map((r) => ({
      id: r,
      label: ROLE_LABELS[r],
      tooltip: ROLE_TOOLTIPS[r],
    })),
    users: filteredUsers.map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      avatarUrl: u.avatarUrl,
      bannerUrl: u.bannerUrl,
      role: u.role,
      isEnvAdmin: isEnvAdmin(u.id),
      firstSignInAt: u.firstSignInAt.toISOString(),
      lastSignInAt: u.lastSignInAt.toISOString(),
    })),
    presets: filteredPresets.map((p) => ({
      id: p.id,
      discordUserId: p.discordUserId,
      role: p.role,
      note: p.note,
      createdById: p.createdById,
      createdAt: p.createdAt.toISOString(),
      revokedAt: p.revokedAt?.toISOString() ?? null,
      consumedAt: p.consumedAt?.toISOString() ?? null,
    })),
  });
}

/** POST — change user role or create preset */
export async function POST(req: NextRequest) {
  const admin = await requireCapability("roles");
  if (!admin) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = membersBodySchema.parse(await req.json());
  const action = body.action;
  const callerIsAdministrator = admin.role === "ADMINISTRATOR";
  const administratorOnly = () =>
    NextResponse.json(
      { error: "Only an Administrator can grant, change or revoke the Administrator role." },
      { status: 403 }
    );

  if (action === "setRole") {
    const targetId = body.targetId;
    const role = body.role ? parseAppRole(body.role) : null;
    if (!targetId || !role) {
      return NextResponse.json({ error: "targetId and role required" }, { status: 400 });
    }

    if (isEnvAdmin(targetId) && role !== "ADMINISTRATOR") {
      return NextResponse.json(
        {
          error:
            "This user is listed in ADMIN_USER_IDS and cannot be demoted while in that list.",
        },
        { status: 400 }
      );
    }

    const existing = await prisma.appUser.findUnique({ where: { id: targetId } });
    if (!existing) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    if (
      !callerIsAdministrator &&
      (role === "ADMINISTRATOR" || existing.role === "ADMINISTRATOR")
    ) {
      return administratorOnly();
    }

    if (
      existing.role === "ADMINISTRATOR" &&
      role !== "ADMINISTRATOR" &&
      !body.confirmDemote
    ) {
      return NextResponse.json(
        { error: "confirmDemote required to demote an Administrator", needsConfirm: true },
        { status: 400 }
      );
    }

    const updated = await prisma.appUser.update({
      where: { id: targetId },
      data: { role },
    });

    await prisma.roleChangeLog.create({
      data: {
        targetId,
        fromRole: existing.role,
        toRole: role,
        actorId: admin.discordId,
        reason: body.reason || null,
      },
    });

    return NextResponse.json({ ok: true, user: updated });
  }

  if (action === "createPreset") {
    const discordUserId = (body.discordUserId || "").trim();
    const role = body.role ? parseAppRole(body.role) : null;
    const note = body.note ? body.note : null;
    if (!discordUserId || !role) {
      return NextResponse.json(
        { error: "discordUserId and role required" },
        { status: 400 }
      );
    }
    if (!callerIsAdministrator && role === "ADMINISTRATOR") {
      return administratorOnly();
    }

    const existingUser = await prisma.appUser.findUnique({
      where: { id: discordUserId },
    });
    if (existingUser) {
      return NextResponse.json(
        {
          error:
            "This user has already signed in. Change their role in the Signed-in users tab.",
        },
        { status: 400 }
      );
    }

    const existing = await prisma.rolePreset.findUnique({
      where: { discordUserId },
    });

    if (existing && !existing.revokedAt && !existing.consumedAt) {
      if (!callerIsAdministrator && existing.role === "ADMINISTRATOR") {
        return administratorOnly();
      }
      const updated = await prisma.rolePreset.update({
        where: { id: existing.id },
        data: { role, note, createdById: admin.discordId },
      });
      return NextResponse.json({ ok: true, preset: updated });
    }

    const preset = await prisma.rolePreset.create({
      data: {
        discordUserId,
        role,
        note,
        createdById: admin.discordId,
      },
    });

    await prisma.roleChangeLog.create({
      data: {
        targetId: discordUserId,
        fromRole: null,
        toRole: role,
        actorId: admin.discordId,
        reason: note || "Role preset created",
      },
    });

    return NextResponse.json({ ok: true, preset });
  }

  if (action === "revokePreset") {
    const id = body.id;
    if (!id) {
      return NextResponse.json({ error: "id required" }, { status: 400 });
    }
    const target = await prisma.rolePreset.findUnique({ where: { id } });
    if (!target) {
      return NextResponse.json({ error: "Preset not found" }, { status: 404 });
    }
    if (!callerIsAdministrator && target.role === "ADMINISTRATOR") {
      return administratorOnly();
    }
    const preset = await prisma.rolePreset.update({
      where: { id },
      data: { revokedAt: new Date() },
    });
    return NextResponse.json({ ok: true, preset });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
