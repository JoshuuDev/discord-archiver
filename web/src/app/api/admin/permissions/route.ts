import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireCapability } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  CAPABILITIES,
  CAPABILITY_IDS,
  DEFAULT_CAPABILITIES,
  mergeCapabilityMatrix,
  type CapabilityId,
} from "@/lib/capabilities";
import type { AppRole } from "@prisma/client";

const EDITABLE_ROLES: AppRole[] = ["USER", "TRUSTED"];

export async function GET() {
  const admin = await requireCapability("permissions");
  if (!admin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const rows = await prisma.roleCapability.findMany();
  const byRole = new Map<AppRole, { capability: string; allowed: boolean }[]>();
  for (const r of rows) {
    const list = byRole.get(r.role) ?? [];
    list.push({ capability: r.capability, allowed: r.allowed });
    byRole.set(r.role, list);
  }

  const matrix = {
    USER: mergeCapabilityMatrix("USER", byRole.get("USER") ?? []),
    TRUSTED: mergeCapabilityMatrix("TRUSTED", byRole.get("TRUSTED") ?? []),
    ADMINISTRATOR: { ...DEFAULT_CAPABILITIES.ADMINISTRATOR },
  };

  return NextResponse.json({ capabilities: CAPABILITIES, matrix });
}

export async function PUT(req: NextRequest) {
  const admin = await requireCapability("permissions");
  if (!admin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = z
    .object({
      role: z.enum(["USER", "TRUSTED"]),
      capability: z.enum(CAPABILITY_IDS as [CapabilityId, ...CapabilityId[]]),
      allowed: z.boolean(),
    })
    .safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }
  if (!EDITABLE_ROLES.includes(body.data.role)) {
    return NextResponse.json({ error: "Cannot edit Administrator" }, { status: 400 });
  }

  await prisma.roleCapability.upsert({
    where: {
      role_capability: {
        role: body.data.role,
        capability: body.data.capability,
      },
    },
    create: {
      role: body.data.role,
      capability: body.data.capability,
      allowed: body.data.allowed,
      updatedById: admin.discordId,
    },
    update: {
      allowed: body.data.allowed,
      updatedById: admin.discordId,
    },
  });

  return NextResponse.json({ ok: true });
}
