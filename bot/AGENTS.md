# bot/ — discord.js extractor

Snapshots Discord channel history into the immutable archive (Message, Attachment, MessageReaction rows), downloads attachments/emoji to MinIO, caches user avatars. Slash command: `/extract <channel> [after] [force]`.

## Commands (run from bot/)
- `npm run build` — tsc → dist/ (also the typecheck).
- `npm run dev` — tsx watch src/index.ts.
- `npm run backfill:avatars` — one-shot avatar cache backfill (src/backfillAvatars.ts).
- `npm run backfill:images` — one-shot derived-copy backfill (src/backfillImages.ts). Reports only; add `--apply` to write. `--kind=attachments|avatars|all` (default all), `--limit=N`, `--no-swap` (derive avatar copies without re-pointing overlay rows), `--report=path`.
- `npm run backfill:remote-images` — one-shot sweep of images a message only *links* to (src/backfillRemoteImages.ts). Reports only; add `--apply` to copy. `--limit=N`, `--retry-failed` (retry URLs that previously failed), `--report=path`. Resumable: a copy already held is skipped, and a URL whose bytes are already archived as an attachment is skipped too.
- `npm run prune:duplicates` — one-shot cleanup of leftover attachment copies from re-extracts (src/pruneDuplicateAttachments.ts). Reports only; add `--apply` to delete. Only removes a `messages/` file no row points at AND whose bytes match a file still in use; refuses while an extract runs. Run on the compose network: `docker compose run --rm --no-deps -v "$PWD/out:/out" bot node dist/pruneDuplicateAttachments.js --report=/out/prune.json`.
- Host `prisma:generate` scripts resolve the schema realpath to the repo-root package.json — use the cp-dance from root AGENTS.md, or run inside the container.
- In-container one-shot: `docker compose exec -T bot node dist/backfillAvatars.js` (rebuild the image first so dist/ is fresh). The image backfill must run on the compose network (MinIO is not published to the host): `docker compose run --rm -v "$PWD/out:/out" bot node dist/backfillImages.js --apply --kind=attachments --report=/out/images.json`.
- `npm run backfill:images` re-reads the `ImageDerivative` table, so it is resumable: a second run only touches what is missing.

## Conventions
- Env parsed/validated in src/config.ts (zod). Required: DISCORD_BOT_TOKEN, DATABASE_URL. MinIO/Redis vars have defaults; `dotenv/config` loads .env.
- Access: `/extract` allowed for guild Server Administrators OR ADMIN_USER_IDS/ADMIN_ROLE_IDS (src/config.ts `canRunExtract`). Never gate on Discord's default command permissions. A `channel_id` in another server is only extracted when that server is in ALLOWED_GUILD_IDS or the caller is in ADMIN_USER_IDS/ADMIN_ROLE_IDS (`canExtractFromGuild` in src/index.ts) — a guild Administrator only has authority over their own server.
- Extraction jobs (src/jobs.ts): one run per channel at a time (in-process claim + `running` row check, refused with an ephemeral reply); jobs left `running` by a previous process are marked `failed` (`interrupted by restart`) at boot; the public failure embed shows only the job id, never the raw error (that stays in the log and `ExtractionJob.error`).
- Extraction writes archive rows in batches (BATCH_SIZE 100); `force` re-snapshots. Adding fields to Message/Attachment requires a hand-written migration + client regen.
- Attachments: downloaded bytes → MinIO via `uploadAttachment` (src/storage.ts), storageKey stored on the row. Keys are named by sha256 and skipped if present; a re-extract reuses the row's stored copy (no download, no new small copies) when the object still exists. The archived bytes are the source of truth, not the Discord CDN URL.
- Avatars: src/avatars.ts caches per-user (AvatarCache row, one per user). Skips when hash unchanged; failed fetches recorded for retry; always download at size=128.
- Emoji: deterministic MinIO keys + `objectExists` dedupe (`uploadEmoji`).
- Derived copies: src/images.ts + src/imageDerivatives.ts write small second copies of big files into `ImageDerivative` (thumb / video / poster). Extraction derives each image right after it uploads; the archive rows are untouched, and originals are never modified or deleted — `originalKey` on the derivative row records where the original lives.
- Linked images: src/remoteImages.ts copies images that only exist as a URL in a message (a pasted link or an embed card) into `RemoteImage`, one row per canonical URL, key `remote/{sha256}{ext}`. Extraction sweeps each new batch; a dead or slow URL never blocks it — each fetch has its own timeout (`REMOTE_IMAGE_*` in src/config.ts) and a per-run cap. A URL whose bytes are already archived as an attachment is skipped, so a message that links to an attachment stores no second copy.
  - Stills over ~200 KB get a 1040 px WebP. Animated GIFs get an H.264 MP4 loop (no audio, faststart) plus a WebP poster; the reader plays it muted and looping, exactly like the GIF it replaced, and keeps it distinct from a real video attachment.
  - sharp counts every frame for an animated input, so `readImageFacts` reads metadata with `limitInputPixels: false` and use `meta.pageHeight` for the real height (otherwise a 54-frame GIF looks 54x too tall). x264 needs even sides: the scale filter rounds width down to an even number too, because odd-width GIFs exist and make the encoder refuse to open.
  - Every fetch is guarded (`downloadRemoteImage` in src/storage.ts), because the URL comes out of message text: every connection goes through an undici `Agent` whose `connect.lookup` refuses non-public addresses (so the check covers the address actually dialed — no DNS rebinding), redirects cap at 5, `REMOTE_IMAGE_TIMEOUT_MS` bounds the request, and the body streams against `REMOTE_IMAGE_MAX_BYTES` (a declared length over it is rejected unread). A response that is neither a declared nor a sniffed image/video is refused, not stored; a copy is stored only as a known image or video type (`safeRemoteContentType`), never as whatever the remote host claimed — `/files/<key>` is served from the site's own origin.

## Boundaries
- Never mutate archive tables outside the extract/backfill flows.
- Overlay tables (CharacterPreset / SpeakerOverride / CharacterSplit / UserOverride) may be written by the avatar backfill to point `avatarKey` at a small copy — that is the editable layer, and `originalKey` on the derivative row keeps the original reachable.
- Never commit secrets; DISCORD_BOT_TOKEN lives in root .env (gitignored). Unit tests: `npm test` (node:test via tsx, `test/*.test.ts`, no DB needed); otherwise verify with `npm run build` and container runs.
