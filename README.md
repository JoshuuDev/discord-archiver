# Discord Archiver

Public web reader for archived Discord messages + admin tools for extraction, TOC-based sectioning, channel combining, and per-user nickname/avatar overrides.

## Stack

- **Bot**: TypeScript + discord.js 14
- **Web**: Next.js 15 (App Router) + Tailwind
- **DB**: PostgreSQL + Prisma
- **Queue**: Redis + BullMQ (ready for jobs)
- **Files**: Versity S3 Gateway (S3-compatible, posix backend: objects are plain files on the `storage_data` volume)
- **Auth**: Discord OAuth for all visitors (roles + Editor Mode). Reader remains public for guests.
- **Deploy**: Docker Compose + **Caddy** (HTTPS reverse proxy)
- **Public paths**: `/archive` (web app), `/files` (stored objects); `/` redirects to `/archive/`

## Features

### Public Reader
- Discord-like dark UI with **resizable** sidebar of sections (width + list scroll preserved)
- Messages show author (with overrides), content, images, files, stickers, **embeds**, **replies**, **forwards**, **slash-command** labels
- Discord markdown (`**bold**`, `_italic_`, spoilers, code blocks, quotes, mentions, custom emoji)
- Infinite scroll (paginated API) for long sections
- Image loading shimmer; in-message attachment dedupe

### Bot `/extract`
- Slash command — **bot-side gate only**: Discord Server Administrators **or** users/roles in `ADMIN_USER_IDS` / `ADMIN_ROLE_IDS`. Not limited by Discord’s Administrator slash default (so allow-listed non–server-admins can run it). Everyone else is blocked.
- Channel picker for the current server, or `channel_id` for any server the bot is in
- Optional `force:true` — re-fetch and **update** messages already in the DB (refreshes `raw` for forwards/slash metadata, attachment hashes, emoji cache, **reaction users**). **Preserves `sectionId`**. Default is insert-only (skips existing IDs).
- Optional `after` — only messages after a message ID (works with force)
- Fetches messages in batches of 100
- Writes to DB every 100 messages (resume-friendly)
- Downloads attachments to MinIO (logs warning if >50 MB, still keeps them)
- Saves reactions with **who reacted** (per emoji + user) in `MessageReaction` and in `raw.reactions[].users`
- Live progress embed on the reply message (created / updated counts)
- Handles thousands of messages without loading everything into memory

### Roles & Editor Mode
- **Guest** – public archive; Settings (localStorage only); Sign in with Discord.
- **User** – signed-in; Settings sync to DB + localStorage.
- **Trusted** – Editor Mode: Edit Character, Separate Character, Recent Edits (overlay DB; archive tables untouched). Character presets (admin-curated) can fill name + profile picture.
- **Administrator** – Admin Panel (TOC, combine, jobs, members/roles, character presets). `ADMIN_USER_IDS` bootstraps Administrator on sign-in.

### Admin Tools (Administrator only)
1. **Members & roles** – signed-in users, role assignment, presets for never-signed-in Discord IDs.
2. **TOC → Sections** – paste TOC text. Parser extracts session titles + message links (supports multi-guild links).
3. **Section Editor** – rename, reorder, delete sections; **Refresh assignments** after `/extract` so new messages fall into existing ranges without recreating sections.
4. **Chapter Editor** – add / rename / delete / reorder chapters; assign exclusive section sets (filter picker by guild/server). A section belongs to at most one chapter.
5. **Combine Channels** – origin + source channels; merges by the origin’s first/last message timestamps.
6. **Character Presets** – create reusable character names and profile pictures for Editor Mode; edits cascade to linked archive overrides until the editor customizes them.
7. **User Overrides (legacy)** – prefer Editor Mode → Edit Character.
8. **Jobs** – view extraction progress.

### Chapters (reader)
- Sidebar header is a **chapter dropdown** (replaces the fixed title when chapters exist).
- Each chapter lists only its sections; sections never appear in more than one chapter.
- Unassigned sections are hidden from the reader until placed in a chapter.
- If no chapters exist yet, the sidebar falls back to a flat list of all sections.

One message belongs to exactly one section. Archive is static (manual re-extract when needed; then use Section Editor → Refresh).

## Hosting Notes

200k messages + ~20 concurrent users is very light. A single small VM (2 vCPU / 4–8 GB) is more than enough. Postgres + Next.js + MinIO will sit almost idle. No expected performance problems.

## Production Deployment (Caddy + HTTPS)

Canonical production host: **`<domain>.com`**.

| Public URL | Service |
|------------|---------|
| `https://<domain>.com/` | Redirect → `/archive/` |
| `https://<domain>.com/archive` | Next.js reader + admin |
| `https://<domain>.com/files/{bucket}/{key}` | Stored objects (attachments, avatars) |

Key points:
- **Caddy** listens on host **80** and **443** (TLS via Let’s Encrypt when `SITE_ADDRESS` is a real domain).
- Web and object storage are **not** published publicly; only Caddy proxies to them on the Docker network.
- Postgres/Redis stay on localhost binds only; object storage has no published ports.
- Next.js uses `basePath: "/archive"`.
- After changing `.env`, recreate affected services:  
  `docker compose up -d --build --force-recreate caddy web`

### Production `.env` values

```bash
SITE_ADDRESS=<domain>.com
NEXTAUTH_URL=https://<domain>.com/archive
MINIO_PUBLIC_URL=https://<domain>.com/files
```

Discord OAuth2 redirect URI:

```text
https://<domain>.com/archive/api/auth/callback/discord
```

### Your steps to fully introduce HTTPS

These are operator steps on DNS / cloud / Discord (not done by Compose alone):

1. **DNS** — Point `<domain>.com` (A/AAAA) at the server public IP. Wait until `dig <domain>.com +short` shows that IP.
2. **Firewall / cloud security group** — Allow inbound **22**, **80**, **443**. Do **not** expose 3000, 9000, or 9001 publicly. Port **80** is required for Let’s Encrypt HTTP-01.
3. **Deploy** this stack with the production env values above, then:
   ```bash
   docker compose up -d --build --force-recreate
   docker compose logs caddy   # confirm certificate issuance
   ```
4. **Discord Developer Portal** → OAuth2 → Redirects → add  
   `https://<domain>.com/archive/api/auth/callback/discord`  
   (remove old `http://IP/...` redirects after cutover).
5. **Smoke-test**
   ```bash
   curl -I https://<domain>.com/          # → redirect to /archive/
   curl -I https://<domain>.com/archive    # → 200
   # example object:
   curl -I https://<domain>.com/files/attachments/...
   ```
6. **Sign in** with Discord on the HTTPS site. Optionally enable HSTS in the Caddyfile only after HTTPS is stable.

Local lab (HTTP, no certs): keep `SITE_ADDRESS=localhost`,  
`NEXTAUTH_URL=http://localhost/archive`, `MINIO_PUBLIC_URL=http://localhost/files`.

## Quick Start

1. Copy env:
   ```bash
   cp .env.example .env
   ```
   Fill in:
   - `DISCORD_BOT_TOKEN`
   - `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET` (for OAuth)
   - `ADMIN_USER_IDS` (your Discord user ID(s))
   - Strong passwords for Postgres & MinIO
   - `NEXTAUTH_SECRET` (random string)
   - `SITE_ADDRESS` — `localhost` (lab) or `<domain>.com` (production TLS)
   - `NEXTAUTH_URL` — **public app URL including `/archive`** (no trailing slash)
     - Local Compose → `http://localhost/archive`
     - Production → `https://<domain>.com/archive`
   - `MINIO_PUBLIC_URL` — browser file base including `/files`
     - Local Compose → `http://localhost/files`
     - Production → `https://<domain>.com/files`
   - Discord OAuth redirect: `${NEXTAUTH_URL}/api/auth/callback/discord`

2. Start everything:
   ```bash
   docker compose up --build
   ```

3. Run migrations (first time / after schema changes):
   ```bash
   # Preferred: run inside the web container (DATABASE_URL is already set there)
   docker compose exec web npx prisma migrate deploy --schema=./shared/prisma/schema.prisma

   # Or from the host — DATABASE_URL is NOT in .env by default (compose injects it).
   # Use localhost because Postgres is published on 127.0.0.1:5432:
   export DATABASE_URL="postgresql://discord:YOUR_POSTGRES_PASSWORD@127.0.0.1:5432/discord_archive"
   npx prisma migrate deploy --schema=./shared/prisma/schema.prisma
   ```

   After schema changes that add Prisma fields (e.g. `Attachment.discordId`), also **rebuild** bot/web so `prisma generate` runs in the image:
   ```bash
   docker compose up -d --build bot web
   ```
   If extract still says “Unknown field `discordId`”, an old volume may be shadowing `node_modules`. Remove only those volumes (not Postgres data):
   ```bash
   docker compose stop bot web
   docker volume rm discord-archiver_bot_node_modules discord-archiver_web_node_modules 2>/dev/null || true
   # volume names may be prefixed with the compose project name — check: docker volume ls | grep node_modules
   docker compose up -d --build bot web
   docker compose exec web npx prisma migrate deploy --schema=./shared/prisma/schema.prisma
   ```

4. Invite the bot to your test server with **Read Message History**, **View Channel**, **Send Messages**, **Embed Links**.

5. In Discord: `/extract` in a channel (guild Server Admin **or** listed in `ADMIN_USER_IDS` / `ADMIN_ROLE_IDS`).
   - Same server: optional `channel` picker, or defaults to the current channel.
   - Another server the bot is in: pass `channel_id` (right‑click channel → Copy Channel ID; enable Developer Mode if needed). `channel_id` overrides `channel`. A channel in a different server is only accepted when that server is in `ALLOWED_GUILD_IDS` or you are in `ADMIN_USER_IDS`/`ADMIN_ROLE_IDS`.
   - To backfill forwards / slash-command metadata / reaction users on already-archived messages: `/extract force:true` (optionally with `after`).

6. Open **http://localhost/archive** – public reader (via Caddy).  
   **http://localhost/archive/admin** – sign in with Discord for tools.  
   Root **http://localhost/** redirects to `/archive/`.  
   (Bare `cd web && npm run dev` serves at `http://localhost:3000/archive` without MinIO path proxy.)

## Test site (host dev server — no containers)

Iterate on the web app without touching the Docker stack: `next dev` on the host, pointed at the **production DB and bot API** (Turbopack hot reload, no rebuilds, no container churn). This is the sanctioned workflow on this host — there is deliberately no second Docker stack (hardcoded published ports collide, one Discord token can't run two sessions, and a fresh DB is empty).

From the repo root:

```bash
cd web
export NVM_DIR="$HOME/.nvm"; . "$NVM_DIR/nvm.sh" >/dev/null; nvm use 24 >/dev/null
set -a; source ../.env; set +a
export DATABASE_URL="postgresql://discord:${POSTGRES_PASSWORD}@127.0.0.1:5432/discord_archive"
export NEXTAUTH_URL="http://localhost:3000/archive"
npm run dev -- -H 127.0.0.1 -p 3000
```

Open http://127.0.0.1:3000/archive. Notes:

- **Bind localhost** (`-H 127.0.0.1`) — this server is internet-facing; never expose the dev server.
- **`NEXTAUTH_URL`** must match the dev origin or Discord OAuth redirects break.
- **Dev sign-in** needs `http://localhost:3000/archive/api/auth/callback/discord` registered in the Discord app's OAuth2 redirects (one-time addition alongside the prod URL).
- **It reads AND writes the production database** — not sandboxed. Edits land in prod.
- Sanity check: `/archive` → 200, `/archive/admin` → 307 (sign-in).
- Same recipe, agent-facing: `web/AGENTS.md` → "Test site" section.

## Project Layout

```
.
├── docker-compose.yml
├── Caddyfile                     # reverse proxy + TLS; /archive + /files
├── .env.example
├── shared/prisma/schema.prisma   # single source of truth for DB
├── bot/
│   ├── src/
│   │   ├── index.ts              # bot entry + /extract command
│   │   ├── extract.ts            # efficient batch extraction + MinIO
│   │   ├── config.ts
│   │   ├── db.ts
│   │   └── storage.ts
│   ├── Dockerfile
│   └── package.json
└── web/
    ├── src/
    │   ├── app/                  # Next.js routes (reader + admin; basePath /archive)
    │   ├── components/MessageList.tsx
    │   └── lib/                  # auth, db, utils, basePath
    ├── Dockerfile
    └── package.json
```

## Status

**Done**
- Extraction bot with progress + attachment storage
- Public Discord-style reader with sections and chapter dropdown
- TOC paste → create sections + assign message ranges (by timestamp / snowflake; multi-guild)
- Section Editor (rename / reorder / delete / refresh assignments after extract)
- Chapter Editor (CRUD + exclusive section membership, guild-filtered picker)
- Combine Channels (time-window merge into origin section)
- User Overrides (global + per-section nickname, custom avatar upload to MinIO)
- Extraction job list
- Docker Compose setup
- Caddy reverse proxy with path routing (`/archive`, `/files`) and HTTPS readiness

**Still nice-to-have**
- Bot command to read a TOC channel automatically
- Reactions / components / polls UI
- Resource limits, private MinIO + signed URLs, optional `www` → apex redirect
- Use `/extract force:true` to backfill forwards, interaction metadata, emoji cache, attachment content hashes, and reaction users without losing section assignments

### Maintenance
- Deduplicate legacy double image attachments (dry-run by default):
  ```bash
  cd web && npm run dedupe:attachments
  # apply: npm run dedupe:attachments -- --apply
  # one section: npm run dedupe:attachments -- --section <sectionId> --apply
  ```
- Markdown unit tests: `cd web && npm run test:markdown`

## Security Notes

- Reader is public by design; `/files/*` serves single objects anonymously (GET/HEAD, `s3:GetObject` only via `storage/policies/`). Bucket listing is denied, so object keys cannot be enumerated.
- Only Caddy should be internet-facing for HTTP(S). Keep Postgres, Redis, the object storage API, and Next.js off public ports.
- Web `/archive/admin` requires Administrator (env `ADMIN_USER_IDS` forces Administrator on sign-in).
- Editor Mode requires Trusted or higher. Overlay edits never mutate archive message rows.
- `/extract` is allowed for guild Server Administrators **or** `ADMIN_USER_IDS` / `ADMIN_ROLE_IDS` (enforced by the bot, not Discord defaults).
- Bot should only be invited to the specific servers you control.
- Keep `.env` out of git.
