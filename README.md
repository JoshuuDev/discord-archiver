# Discord Archiver

Public web reader for archived Discord messages + admin tools for extraction, TOC-based sectioning, channel combining, and per-user nickname/avatar overrides.

## Stack

- **Bot**: TypeScript + discord.js 14
- **Web**: Next.js 16 (App Router) + Tailwind
- **DB**: PostgreSQL + Prisma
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
- Downloads attachments to object storage (logs warning if >50 MB, still keeps them)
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
- Postgres stays on a localhost bind only; object storage has no published ports.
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
   `https://<domain>.com/archive/api/auth/callback/discord`.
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

   After schema changes, also **rebuild** bot/web so `prisma generate` runs in the image:
   ```bash
   docker compose up -d --build bot web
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
│   │   ├── extract.ts            # batch extraction + object storage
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

## License

MIT. See [LICENSE](LICENSE).
