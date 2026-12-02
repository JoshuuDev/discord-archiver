import { z } from "zod";
import "dotenv/config";

const envSchema = z.object({
  DISCORD_BOT_TOKEN: z.string().min(1),
  DISCORD_CLIENT_ID: z.string().optional(),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default("redis://localhost:6379"),
  MINIO_ENDPOINT: z.string().default("localhost"),
  MINIO_PORT: z.coerce.number().default(9000),
  MINIO_USE_SSL: z
    .string()
    .default("false")
    .transform((v) => v === "true"),
  MINIO_ACCESS_KEY: z.string().default("minioadmin"),
  MINIO_SECRET_KEY: z.string().default("minioadmin"),
  MINIO_BUCKET_ATTACHMENTS: z.string().default("attachments"),
  MINIO_BUCKET_AVATARS: z.string().default("avatars"),
  ADMIN_USER_IDS: z
    .string()
    .default("")
    .transform((v) =>
      v
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    ),
  ADMIN_ROLE_IDS: z
    .string()
    .default("")
    .transform((v) =>
      v
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    ),
  ALLOWED_GUILD_IDS: z
    .string()
    .default("")
    .transform((v) =>
      v
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    ),
  ATTACHMENT_WARN_SIZE: z.coerce.number().default(50 * 1024 * 1024),
  // Linked-image copies (pasted image URLs, embed card images). A dead URL must
  // never slow an extraction down, so each run is capped and each fetch is
  // time-limited; anything skipped is still listed in the report and picked up
  // by the next run.
  REMOTE_IMAGE_MAX_BYTES: z.coerce.number().default(25 * 1024 * 1024),
  REMOTE_IMAGE_MAX_PER_RUN: z.coerce.number().default(500),
  REMOTE_IMAGE_TIMEOUT_MS: z.coerce.number().default(15000),
});

export const config = envSchema.parse(process.env);

/**
 * Bot allow-list: user IDs and role IDs from env.
 * Does not include Discord Server Administrator — use canRunExtract for that.
 */
export function isAdmin(userId: string, memberRoleIds: string[] = []): boolean {
  if (config.ADMIN_USER_IDS.includes(userId)) return true;
  return memberRoleIds.some((r) => config.ADMIN_ROLE_IDS.includes(r));
}

/**
 * Who may run /extract (and similar bot tools):
 * - Discord Server Administrator in the invocation guild, OR
 * - user id in ADMIN_USER_IDS, OR
 * - role id in ADMIN_ROLE_IDS
 */
export function canRunExtract(opts: {
  userId: string;
  memberRoleIds?: string[];
  isGuildAdministrator?: boolean;
}): boolean {
  if (opts.isGuildAdministrator) return true;
  return isAdmin(opts.userId, opts.memberRoleIds ?? []);
}
