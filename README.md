# Discord Archive

Public web reader for archived Discord messages + admin tools for extraction, TOC-based sectioning, channel combining, and per-user nickname/avatar overrides.

## Stack

- **Bot**: TypeScript + discord.js 14
- **Web**: Next.js 15 (App Router) + Tailwind
- **DB**: PostgreSQL + Prisma
- **Queue**: Redis + BullMQ (ready for jobs)
- **Files**: MinIO (S3-compatible)
- **Auth**: Discord OAuth (admin tools only). Reader is public.
- **Deploy**: Docker Compose

## Features

### Public Reader
- Discord-like dark UI with sidebar of sections
- Messages show author (with overrides), content, images, files, stickers
- Basic Discord markdown + clickable links

### Bot `/extract`
- Slash command (admins / listed users only)
- Channel picker for the current server, or `channel_id` for any server the bot is in
- Fetches messages in batches of 100
- Writes to DB every 100 messages (resume-friendly)
- Downloads attachments to MinIO (logs warning if >50 MB, still keeps them)
- Live progress embed on the reply message
- Handles thousands of messages without loading everything into memory

### Admin Tools (Discord OAuth, restricted to `ADMIN_USER_IDS`)
1. **TOC → Sections** – paste TOC text (supports all formats you listed). Parser extracts session titles + message links. Missing links are reported but processing continues. Backend then assigns messages from each start ID until the next section.
2. **Combine Channels** – origin + source channels; merges by the origin’s first/last message timestamps.
3. **User Overrides** – global or per-section nickname + custom avatar upload.
4. **Jobs** – view extraction progress.

One message belongs to exactly one section. Archive is static (manual re-extract when needed).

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

3. Run migrations (first time):
   ```bash
   docker compose exec web npx prisma migrate dev --schema=./shared/prisma/schema.prisma --name init
   # or from host (inside web/ or bot/): npx prisma migrate dev --schema=../shared/prisma/schema.prisma --name init
   ```

4. Invite the bot to your test server with **Read Message History**, **View Channel**, **Send Messages**, **Embed Links**.

5. In Discord: `/extract` in a channel (must be admin or listed in `ADMIN_USER_IDS`).
   - Same server: optional `channel` picker, or defaults to the current channel.
   - Another server the bot is in: pass `channel_id` (right‑click channel → Copy Channel ID; enable Developer Mode if needed). `channel_id` overrides `channel`.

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
- Public Discord-style reader with sections
- TOC paste → create sections + assign message ranges (by timestamp / snowflake)
- Combine Channels (time-window merge into origin section)
- User Overrides (global + per-section nickname, custom avatar upload to MinIO)
- Extraction job list
- Docker Compose setup

**Still nice-to-have**
- Better Discord markdown / embed renderer
- Infinite scroll / “load more” on the reader (currently loads first 50)
- Bot command to read a TOC channel automatically
- Production hardening (HTTPS, resource limits, etc.)

## Security Notes

- Reader is public by design.
- Only users listed in `ADMIN_USER_IDS` can access `/admin` and run `/extract`.
- Bot should only be invited to the specific servers you control.
- Keep `.env` out of git.
