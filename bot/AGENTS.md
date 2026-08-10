# bot/ — discord.js extractor

Snapshots Discord channel history into the immutable archive (Message, Attachment, MessageReaction rows), downloads attachments/emoji to MinIO, caches user avatars. Slash command: `/extract <channel> [after] [force]`.

## Commands (run from bot/)
- `npm run build` — tsc → dist/ (also the typecheck).
- `npm run dev` — tsx watch src/index.ts.
- `npm run backfill:avatars` — one-shot avatar cache backfill (src/backfillAvatars.ts).
- Host `prisma:generate` scripts resolve the schema realpath to the repo-root package.json — use the cp-dance from root AGENTS.md, or run inside the container.
- In-container one-shot: `docker compose exec -T bot node dist/backfillAvatars.js` (rebuild the image first so dist/ is fresh).

## Conventions
- Env parsed/validated in src/config.ts (zod). Required: DISCORD_BOT_TOKEN, DATABASE_URL. MinIO/Redis vars have defaults; `dotenv/config` loads .env.
- Access: `/extract` allowed for guild Server Administrators OR ADMIN_USER_IDS/ADMIN_ROLE_IDS (src/config.ts `canRunExtract`). Never gate on Discord's default command permissions.
- Extraction writes archive rows in batches (BATCH_SIZE 100); `force` re-snapshots. Adding fields to Message/Attachment requires a hand-written migration + client regen.
- Attachments: downloaded bytes → MinIO via `uploadAttachment` (src/storage.ts), storageKey stored on the row. The archived bytes are the source of truth, not the Discord CDN URL.
- Avatars: src/avatars.ts caches per-user (AvatarCache row, one per user). Skips when hash unchanged; failed fetches recorded for retry; always download at size=128.
- Emoji: deterministic MinIO keys + `objectExists` dedupe (`uploadEmoji`).

## Boundaries
- Never mutate archive tables outside the extract/backfill flows.
- Never commit secrets; DISCORD_BOT_TOKEN lives in root .env (gitignored). No tests exist — verify logic with `npm run build` and container runs.
