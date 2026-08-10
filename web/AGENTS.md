# web/ — Next.js reader + editor

Next.js 15.1.3 App Router, basePath `/archive` (next.config.ts). Reader at `/archive`, editor at `/archive/editor/…`, admin at `/archive/admin/…`. Discord OAuth via next-auth (src/lib/auth.ts), roles in src/lib/roles.ts.

## Commands (run from web/)
- `npm run dev` — next dev.
- `npm run build` — `next build`; the real gate (typecheck only; Next 16 no longer lints in build). `npm run lint` works (flat config, eslint 9 + eslint-config-next 16) but surfaces ~43 pre-existing issues — fixing them is a separate task.
- `npx tsc --noEmit` — typecheck.
- Unit tests: no `npm test`. `npm run test:<toc|markdown|mentions|roles|overlay|search|scroll|combine|presets|clipboard>` — per-file tsx scripts (src/lib/*.test.ts). They import prisma, so source env first:
  `set -a; source ../.env; set +a; export DATABASE_URL="postgresql://discord:${POSTGRES_PASSWORD}@127.0.0.1:5432/discord_archive"`

## Structure
- `src/lib/messages.ts` — Message → DTO mapping; avatar/mention/attachment resolution happens here per page load. Most logic lives in src/lib/*.ts with a matching *.test.ts.
- `src/app/api/` — route handlers: `/api/sections/[id]/messages` (public reads), `/api/editor/*`, `/api/admin/*`, `/api/search`, `/api/settings`, `/api/user/*`. Path alias `@/*` → `./src/*`.
- `src/app/(reader)/` — public pages; `src/app/editor/` + `src/app/admin/` — gated areas.

## Conventions
- Resolve avatars/mentions/attachments server-side when building DTOs, never in the client.
- Never emit Discord CDN URLs (cdn.discordapp.com) for identity-critical images — they 404 permanently after avatar changes. Resolve through the MinIO cache (AvatarCache/EmojiCache/Attachment.storageKey) via `getMinioUrl` (src/lib/utils.ts).
- Editor/admin routes write ONLY overlay tables (SpeakerOverride, EditEvent, …). Never write archive tables from the web app.
- Rendering stays resilient: broken images are hidden, never shown as broken-image icons (MessageList.tsx pattern).

## Boundaries
- No archive-table writes from web code.
- Test files import prisma — never run tests without sourcing .env + DATABASE_URL.
- Enforce roles (src/lib/roles.ts) on every editor/admin route; don't trust client-side gating.
