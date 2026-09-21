# web/ — Next.js reader + editor

Next.js 16.3 App Router, basePath `/archive` (next.config.ts). Reader at `/archive`, editor at `/archive/editor/…`, admin at `/archive/admin/…`. Discord OAuth via next-auth (src/lib/auth.ts), roles in src/lib/roles.ts.

## Commands (run from web/)
- `npm run dev` — next dev.
- `npm run build` — `next build`; the real gate (typecheck only; Next 16 no longer lints in build). `npm run lint` currently FAILS at config load (`typescript-eslint does not support TS 7.0`, thrown by eslint-config-next) — pre-existing, not CI-gated; the older ~43-issue backlog note applies only once that is resolved.
- `npx tsc --noEmit` — typecheck.
- Unit tests: no `npm test`. `npm run test:<toc|markdown|mentions|roles|overlay|search|where|identity|guards|highlight|scroll|paging|combine|presets|preset-paging|clipboard|selection|contact|analytics|activity|interaction|capabilities>` — per-file tsx scripts (src/lib/*.test.ts). They import prisma, so source env first:
  `set -a; source ../.env; set +a; export DATABASE_URL="postgresql://discord:${POSTGRES_PASSWORD}@127.0.0.1:5432/discord_archive"`

## Test site (host dev server — no containers)
Sanctioned web iteration loop: `next dev` ON THE HOST against the PROD DB + bot API — Turbopack hot reload, zero container churn. Do NOT spin up a second docker stack (decided 2026-08: hardcoded published ports collide, one Discord token can't run two sessions, fresh DB is empty — see root AGENTS.md). From the repo root:

```bash
cd web
export NVM_DIR="$HOME/.nvm"; . "$NVM_DIR/nvm.sh" >/dev/null; nvm use 24 >/dev/null
set -a; source ../.env; set +a
export DATABASE_URL="postgresql://discord:${POSTGRES_PASSWORD}@127.0.0.1:5432/discord_archive"
export NEXTAUTH_URL="http://localhost:3000/archive"
npm run dev -- -H 127.0.0.1 -p 3000
```

- Site: http://127.0.0.1:3000/archive (bind `-H 127.0.0.1` — this host is public).
- `NEXTAUTH_URL` must match the dev origin or Discord OAuth redirects break.
- Dev login requires `http://localhost:3000/archive/api/auth/callback/discord` in the Discord app's registered redirect URIs (one-time, user-side).
- The dev server reads AND WRITES the prod DB — not sandboxed.
- Sanity check: `/archive` → 200, `/archive/admin` → 307 (sign-in).

## Structure
- `src/lib/messages.ts` — Message → DTO mapping; avatar/mention/attachment resolution happens here per page load. Most logic lives in src/lib/*.ts with a matching *.test.ts.
- `src/app/api/` — route handlers: `/api/sections/[id]/messages` (public reads), `/api/editor/*`, `/api/admin/*`, `/api/search`, `/api/settings`, `/api/user/*`. Path alias `@/*` → `./src/*`.
- `src/app/(reader)/` — public pages; `src/app/editor/` + `src/app/admin/` — gated areas.

## Archive search
`GET /api/search` (`src/app/api/search/route.ts`) serves the header search bar. Keep these invariants:
- **Every filter runs in SQL.** `src/lib/searchWhere.ts` builds the whole WHERE (keywords, from:, mentions:, has:, dates, in:, character:); `MAX_CANDIDATES` only bounds the character-precedence candidate pass — it is *not* a window that decides which messages are searchable. Filters applied in JS after a capped query was the bug that made `has:link`, `character:` and `sort:reactions:` silently search only the last month.
- **Names resolve server-side.** `src/lib/searchIdentity.ts` turns `from:`/`mentions:`/`character:` tokens (username, display name, preset name, or id) into ids: case-insensitive substring, `_` treated as a space. Unresolved tokens come back in `unresolved` so the UI can say "No author named …". Free text deliberately does **not** match author names — people are found with `from:`.
- **Only messages in a session are searchable** (`sectionId: { not: null }`); messages without a section cannot be opened in the reader.
- **Indexes:** the `20260921040000_search_trigram_indexes` migration adds `pg_trgm` GIN indexes on `Message.content`, `Attachment.filename` and the author name columns — substring matching cannot use a btree index, and without them every keyword scans the whole table. On production pre-build them with `CREATE INDEX CONCURRENTLY` (the migration uses `IF NOT EXISTS` and is then a no-op).
- **Requests are guarded:** 60 s in-process result cache, `Cache-Control: private, max-age=30`, and a 60-req/min per-IP token bucket (429). Superseded (aborted) requests skip analytics.
- **The client never paints a stale result:** `ArchiveSearchBar` aborts the previous request, clears results on every keystroke, and drops any response whose sequence id is not the current one. While a search runs, only "Searching…" shows.
- Reaction filters (`reactions:`, `sort:reactions:`) were removed — they could only ever sort inside the capped window, so every score came back 0.
- Hidden-message filtering uses the `MessageContentOverride` relation (`contentOverride: { is: { hidden: true } }` family), not a `notIn` list of every hidden id.

## Conventions
- Resolve avatars/mentions/attachments server-side when building DTOs, never in the client.
- Never emit Discord CDN URLs (cdn.discordapp.com) for identity-critical images — they 404 permanently after avatar changes. Resolve through the MinIO cache (AvatarCache/EmojiCache/Attachment.storageKey) via `getMinioUrl` (src/lib/utils.ts).
- Editor/admin routes write ONLY overlay tables (SpeakerOverride, EditEvent, …). Never write archive tables from the web app.
- A **character** is one `CharacterSplit` row per contiguous range, so one logical character can be several rows. The Separate Character tool normalizes the selection into consecutive runs of that user's messages (`src/lib/characterSelection.ts`) and posts `ranges[]` to `POST /api/editor/splits`; rows sharing `sectionId`+`discordUserId`+`nickname`+`avatarKey`+`characterPresetId` are treated as the same character by the PATCH/DELETE routes.
- The Separate Character tool is two cards: pick a mode, then fill in the character details (the messages are selected on the page, so the details card carries the only range summary). Holding **Shift** anywhere in the tool is a temporary range mode (the mode radios never move): first click anchors, hovering extends, a second click commits, and further ranges add to the selection instead of replacing it.
- Picking a session in the sidebar opens it at the top: the click clears that session's remembered position (`clearSharedSectionScroll`). Refresh, Back, search/`#msg-` jumps and the editor round-trip still restore where you were.
- Scroll-up paging is **level-triggered**, not `IntersectionObserver`: `shouldLoadOlder` (600 px, `src/lib/messagePaging.ts`) is re-checked on every scroll, after every commit that can open a gate, and on container resize. Keep the post-commit re-check — an edge-triggered observer loses the one event that matters when a load is refused while a restore is pending or a page is in flight, and the reader gets stranded at the top of the loaded window.
- Rendering stays resilient: broken images are hidden, never shown as broken-image icons (MessageList.tsx pattern).

## Boundaries
- No archive-table writes from web code.
- Test files import prisma — never run tests without sourcing .env + DATABASE_URL.
- Enforce roles (src/lib/roles.ts) on every editor/admin route; don't trust client-side gating.


<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
