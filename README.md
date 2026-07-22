# Discord Archive

Public web reader for archived Discord messages + admin tools for extraction, TOC-based sectioning, channel combining, and per-user nickname/avatar overrides.

## Stack

- **Bot**: TypeScript + discord.js 14
- **Web**: Next.js 15 (App Router) + Tailwind
- **DB**: PostgreSQL + Prisma
- **Queue**: Redis + BullMQ (ready for jobs)
- **Files**: MinIO (S3-compatible)
- **Auth**: Discord OAuth for all visitors (roles + Editor Mode). Reader remains public for guests.
- **Deploy**: Docker Compose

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
- **Dungeon Master / Administrator** – Admin Panel (TOC, combine, jobs, members/roles, character presets). `ADMIN_USER_IDS` bootstraps Administrator on sign-in.

### Admin Tools (role ≥ Dungeon Master)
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

## Production Deployment (port 80)

Key points:
- Web is published on host port 80 (`80:3000` in compose); the app still listens on 3000 inside the container.
- Set `NEXTAUTH_URL=http://YOUR_PUBLIC_IP` (or your domain) **without** `:80`.
- Register `http://YOUR_PUBLIC_IP/api/auth/callback/discord` in the Discord Developer Portal → OAuth2 → Redirects.
- Internal services (Postgres, Redis) are bound to localhost only.
- MinIO is on port 9000 for file serving (`MINIO_PUBLIC_URL` must be browser-reachable).
- Dockerfiles build production bundles (`npm run build` + `start`).
- After changing `.env`, recreate the web container so env vars reload: `docker compose up -d --force-recreate web`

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
   - `NEXTAUTH_URL` — **must match the URL you open in the browser**
     - Local only → `http://localhost:3000`
     - Remote → `http://100.x.x.x:3000`
     - Production on port 80 → `http://YOUR_PUBLIC_IP` (omit `:80`; default HTTP port)
     - Also add `http://YOUR_URL/api/auth/callback/discord` in the Discord Developer Portal → OAuth2 → Redirects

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
   - Another server the bot is in: pass `channel_id` (right‑click channel → Copy Channel ID; enable Developer Mode if needed). `channel_id` overrides `channel`.
   - To backfill forwards / slash-command metadata / reaction users on already-archived messages: `/extract force:true` (optionally with `after`).

6. Open http://localhost:3000 – public reader.  
   http://localhost:3000/admin – sign in with Discord for tools.

## Project Layout

```
.
├── docker-compose.yml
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
    │   ├── app/                  # Next.js routes (reader + admin)
    │   ├── components/MessageList.tsx
    │   └── lib/                  # auth, db, utils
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

**Still nice-to-have**
- Bot command to read a TOC channel automatically
- Reactions / components / polls UI
- Production hardening (HTTPS, resource limits, etc.)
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

- Reader is public by design.
- Web `/admin` requires Dungeon Master or Administrator (env `ADMIN_USER_IDS` forces Administrator on sign-in).
- Editor Mode requires Trusted or higher. Overlay edits never mutate archive message rows.
- `/extract` is allowed for guild Server Administrators **or** `ADMIN_USER_IDS` / `ADMIN_ROLE_IDS` (enforced by the bot, not Discord defaults).
- Bot should only be invited to the specific servers you control.
- Keep `.env` out of git.
