import { PrismaClient } from "@prisma/client";

// Hot-reload singleton: reuse the Prisma client across dev-server restarts
// instead of exhausting connections. The global is deliberately untyped-safe
// only inside this module; the declared global gives us a typed handle.
declare global {
  // eslint-disable-next-line no-var -- required for global augmentation
  var prisma: PrismaClient | undefined;
}

export const prisma =
  globalThis.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") globalThis.prisma = prisma;
