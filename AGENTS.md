# Discord Archiver

Discord archive viewer behind archive.example.com. Monorepo: `bot/` (discord.js extractor), `web/` (Next.js reader/editor), `shared/` (Prisma schema + migrations). Runs as docker-compose on this host (postgres, redis, storage, bot, web, caddy).

## Stack
- Node 24 in Docker (`node:24-alpine`). Use Node 24 on the host too.
- npm per package: `bot/` and `web/` each own package.json + lockfile. Root package.json only holds the prisma CLI. Never install at the root.
- Next.js 16.3 App Router, basePath `/archive` (web/next.config.ts). Prisma 7 + Postgres 18. S3 object storage via Versity S3 Gateway (posix backend, service `storage`; app env vars keep their `MINIO_*` names). discord.js 14. Caddy reverse proxy.

## Commands
- Live system runs via docker-compose; per-package npm scripts exist for dev/typecheck only.
- Web unit tests: no `npm test`. Per-file tsx scripts: `cd web && npm run test:<toc|markdown|mentions|roles|overlay|search|where|identity|guards|highlight|search-paging|multidto|scroll|paging|combine|presets|preset-paging|clipboard|selection|contact|analytics|analytics-report|activity|interaction|capabilities|avatarcard|client-ip|optimize>`. CI runs every `test:*` script in web/package.json against a fresh DB seeded by `web/scripts/ci-seed.sql`, so a new script is picked up automatically. They import prisma, so source env first:
  `set -a; source ../.env; set +a; export DATABASE_URL="postgresql://discord:${POSTGRES_PASSWORD}@127.0.0.1:5432/discord_archive"`
- Typecheck: `cd web && npx tsc --noEmit`; `cd bot && npm run build` (bot build IS tsc).
- The real gate is `next build` (typecheck only — Next 16 removed linting from the build). `npm run lint` loads typescript-eslint against the TS 6 API (`@typescript/typescript6`, redirected in web/eslint.config.mjs) because it refuses TS 7. It runs but reports a pre-existing backlog (mostly React Compiler `react-hooks/*` rules) and is not CI-gated.
- DB access: `psql` is not on the host. Query via `docker compose exec -T postgres psql -U discord -d discord_archive -c "..."`.

## Structure
- `bot/` — extractor: `/extract` snapshots channel history into immutable Message rows, downloads attachments to MinIO, caches avatars/emoji. See bot/AGENTS.md.
- `web/` — reader + editor/admin. `src/lib/messages.ts` maps Messages → DTOs (avatar/mention/attachment resolution per page load). See web/AGENTS.md.
- `shared/prisma/` — single source of truth: `schema.prisma` + hand-written migrations, bind-mounted into both containers. `ImageDerivative` (added 2026-09) points at the small second copies of big images (thumb / video / poster) and records `originalKey`; the archive rows are never touched by it. `RemoteImage` (added 2026-09) holds one copy per image a message only *links* to (a pasted URL or an embed card), keyed by the canonical URL — the bytes Discord and Tenor are free to drop later.
- `docker-compose.yml` — all services; postgres on 127.0.0.1:5432; object storage (`storage`) is not published; browsers reach objects via Caddy `/files/*` → `MINIO_PUBLIC_URL`.
- `Caddyfile` — `{$SITE_ADDRESS}` (localhost vs archive.example.com); `/archive*` → web:3000, `/files/*` → storage:9000.
- `.env` — real secrets (gitignored); `.env.example` documents every var. Never echo/print .env values.

## Conventions
- Archive tables are IMMUTABLE. `Message` rows only change via `/extract force`. All edits live in overlay tables (SpeakerOverride, CharacterPreset, EditEvent, …) resolved at read time. Never write archive tables from web code.
- Migrations: hand-written SQL at `shared/prisma/migrations/<YYYYMMDDHHMMSS>_<name>/migration.sql`, prisma-generated format (`-- CreateTable` header). Apply with migrate deploy, never `migrate dev` on the live DB.
- Never let web serve Discord CDN URLs for identity-critical images. CDN avatar URLs are hash-addressed and 404 forever once the user changes their avatar. Cache image bytes in MinIO at extraction (AvatarCache/EmojiCache/Attachment.storageKey/RemoteImage pattern) and resolve through the cache when building DTOs.
- Big images are served from a small second copy, never by rewriting the original. `ImageDerivative` rows (written by the bot at extraction or by the image backfill) hold the derived object's key; the archive row keeps pointing at the original bytes, which are never modified or deleted. New uploads derive a copy at extraction time, so a fresh image is optimized without a backfill run.
- MinIO keys: attachments `messages/{messageId}/{sha256}{ext}` (content-addressed since 2026-12, `objectExists` dedupe so a retry or re-extract never stores a second copy; older objects keep their `{uuid}` names); avatars `users/{userId}/{uuid}{ext}` (non-deterministic); emoji `emojis/{emojiId}{ext}` (deterministic, `objectExists` dedupe).
- Commits: short plain-language titles describing the user-visible change, conventional prefixes (`fix(web): …`, `feat(bot): …`). No class names/ratios/jargon in titles.
- Prisma 7: the DB URL comes from `prisma.config.ts` (root, bot/, web/ each have one; it reads `DATABASE_URL` from the environment, Prisma no longer loads `.env` itself), not from schema.prisma. PrismaClient needs the `@prisma/adapter-pg` adapter (see bot/src/db.ts, web/src/lib/db.ts); any new script that makes its own client must pass it too. `prisma db execute` no longer takes `--schema`/`--url`.
- Prisma client regen gotcha: `npx prisma generate --schema=../shared/prisma/schema.prisma` resolves the schema's realpath to the REPO-ROOT package.json and regenerates into root node_modules. Correct host-side regen (matches Dockerfile): `cd web && cp -r ../shared/prisma ./prisma && npx prisma generate --schema=./prisma/schema.prisma && rm -rf ./prisma` (same for bot/).

## Boundaries
- Ask first: plan + design approval before implementing non-trivial changes; explicit approval before deploying; never push commits unless asked.
- Never: mount host node_modules over containers (stale Prisma client); run `docker compose up` in foreground (long-lived — use background=true); print .env contents; run `migrate dev` on the live DB.

## Testing / Verification
- Web logic: per-file tsx tests (Commands section) with env sourced.
- Typecheck: web `npx tsc --noEmit`, bot `npm run build`.
- Migrations without touching prod: `docker run --rm -d -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55432:5432 postgres:18-alpine`, then `DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55432/postgres npx prisma migrate deploy --schema=…`, then `docker rm -f <name>`.
- Deploy: `docker compose build bot web` (background) → `docker compose exec -T web npx prisma migrate deploy --schema=./shared/prisma/schema.prisma` → `docker compose up -d bot web` (background=true) → verify: `curl -s -o /dev/null -w '%{http_code}' https://archive.example.com/archive`, spot-check `authorAvatar` is a archive.example.com/files URL, `docker compose logs` for errors.
- One-shot data scripts run in the container: `docker compose exec -T bot node dist/backfillAvatars.js` (rebuild the bot image first so dist/ is fresh). The derived-image backfill must run on the compose network because MinIO is not published to the host: `docker compose run --rm -v "$PWD/out:/out" bot node dist/backfillImages.js --apply --kind=attachments --report=/out/images.json` (reports only without `--apply`; `--kind=avatars` also re-points overlay avatar keys at the small copy, `--no-swap` to skip that). Linked images (URLs a message only mentions) are swept the same way and also need the compose network: `docker compose run --rm --no-deps -v "$PWD/out:/out" bot node dist/backfillRemoteImages.js --apply --report=/out/linked.json`.
- Web iteration without containers: host dev server at http://127.0.0.1:3000/archive against prod DB + bot API (hot reload, no rebuilds) — full recipe + env overrides in web/AGENTS.md ("Test site" section). No second docker stack (hardcoded published ports collide, one Discord token can't run two sessions, fresh DB is empty).
- Docker-run verification can leave root-owned `.next` → clean with `sudo rm -rf`.

## Nested agents
- `bot/AGENTS.md` — extraction bot specifics.
- `web/AGENTS.md` — reader/editor/admin app specifics.
