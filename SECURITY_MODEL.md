# Discord Archiver threat model

_Built from the code (discord-archiver). Statements marked **(user)** come from the owner; everything else is inferred from the code._

## System overview
Discord Archiver archives Discord server history and serves it at `archive.example.com/archive`. A single host runs docker-compose (`docker-compose.yml`): Postgres, Redis, MinIO, the discord.js bot, the Next.js web app, Caddy.

## Components
| Name | Code | Notes |
|---|---|---|
| **Reader** | `web/src/app/(reader)/`, `web/src/app/api/sections/`, `web/src/app/api/search/`, `web/src/components/`, `web/src/lib/messages.ts`, `discordMarkdown.ts`, `messageVisibility.ts` | Public, unauthenticated reads; renders Discord markdown with `dangerouslySetInnerHTML` (`MessageContentView.tsx`, `EmbedCard.tsx`). |
| **Auth** | `web/src/lib/auth.ts`, `roles.ts`, `capabilities.ts`, `localAccess.ts`, `web/src/app/api/auth/`, `web/src/app/api/admin/local-login/` | Discord OAuth (`identify`) via Auth.js JWT sessions; roles USER/TRUSTED/ADMINISTRATOR plus a per-role capability matrix; `ADMIN_USER_IDS` forces admin; loopback-only local-admin auto-login. |
| **Editor** | `web/src/app/editor/`, `web/src/app/api/editor/`, `web/src/app/api/user/`, `web/src/app/api/settings/` | Trusted users write overlay tables (speaker overrides, splits, presets, avatars); users manage private presets/settings. |
| **Admin** | `web/src/app/admin/`, `web/src/app/api/admin/` (excluding local-login) | Roles/permissions, TOC/sections/chapters, combine, analytics. |
| **Bot** | `bot/src/` (extract, storage, remoteImages, avatars, images) | Holds the Discord bot token; fetches attacker-influenced URLs from message text (guarded in `downloadRemoteImage`). |
| **Infra** | `docker-compose.yml`, `Caddyfile`, `*/Dockerfile`, `shared/prisma/`, `.github/` | Caddy is the only public listener (80/443); Postgres/Redis/MinIO console bound to 127.0.0.1; MinIO buckets `attachments`/`avatars` allow anonymous `s3:GetObject` only (`minio/policies/`, no listing), served via `/files/*`. |

## Trust boundaries and entry points
- **Internet → Caddy → web** (`/archive*`): anyone. Public: reader pages, `GET /api/sections/[id]/messages`, `GET /api/search`, `POST /api/events` (analytics beacon), `POST /api/contact`. Signed-in (any Discord account): `/api/settings`, `/api/user/*`. TRUSTED+: `/api/editor/*`. Admin/capability-gated: `/api/admin/*`.
- **Internet → Caddy → MinIO** (`/files/*`): anonymous GET/HEAD of a single object key; Caddy rejects bucket roots, dot segments and query strings. Keys are UUID / sha256 / Discord id based and cannot be listed.
- **Discord → bot**: slash commands (`/extract` gated by server admin or `ADMIN_USER_IDS`/`ADMIN_ROLE_IDS`), message content and embed URLs from any server member (stored and later rendered; remote images fetched server-side).
- **Caddy → X-Forwarded-For**: local-admin login (`localAccess.ts`) and the per-IP rate limiters (`clientIp.ts`) both trust only the rightmost XFF entry, which Caddy appends; anything left of it is client-supplied.

## Assets
**(user)** Ranked highest: secrets (Discord bot token, OAuth secret, MinIO/DB credentials), the host itself (compromise of the box reaches anything else it hosts), and admin/role control. Archived content and hidden messages were not ranked highest.

- Role and capability control (becoming TRUSTED/ADMINISTRATOR, the permissions matrix).
- Archived content, especially messages hidden by the admin overlay (`MessageContentOverride.hidden`), which must never reach non-admins.
- Overlay integrity (who a message appears to be from: speaker overrides, character splits, presets).
- Secrets in `.env`: Discord bot token, OAuth client secret, `NEXTAUTH_SECRET` (forges any session), MinIO root creds, Postgres password.
- The host and analytics data (IPs, user activity).

## Attacker profiles
- Anonymous internet visitor (public reader, search, events, contact, `/files/*`).
- Any Discord user who signs in (gets USER automatically; inferred from `upsertAppUserFromDiscord`).
- Discord server member who posts content later archived (stored XSS, SSRF via linked images).
- **(user)** Trusted editors are fully trusted (friends/mods): abuse that needs the TRUSTED role or the editor capability is low priority.

## Existing controls
- Role re-read from DB on every gated request (`resolveLiveRole`), failing closed: a missing `AppUser` row or a failed read means no role, not the JWT's cached one (except `ADMIN_USER_IDS` and the loopback local admin); capability matrix in `capabilities.ts`.
- Single visibility rule `visibleMessageWhere` for hidden messages.
- Archive tables immutable from web code; editors write overlay tables only.
- Remote image fetch guard: public-address check per hop, 5 redirects, timeout, size cap, content-type allow-list.
- Rate limits: search 120/min, events 120/min, contact 3/hour per IP (in-memory).
- Caddy security headers (`nosniff`, referrer policy); internal services not published.

## Out of scope / accepted risk
- **(user)** Editor-only abuse by Trusted users (see attacker profiles).

## Open questions
- Local-admin auto-login and analytics/Caddy log parsing were left in scope (not ruled out).
- No separate infrastructure repository; deployment facts come from `docker-compose.yml` and `Caddyfile` in this repo.
