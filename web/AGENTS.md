# web/ — Next.js reader + editor

Next.js 16.3 App Router, basePath `/archive` (next.config.ts). Reader at `/archive`, editor at `/archive/editor/…`, admin at `/archive/admin/…`. Discord OAuth via next-auth (src/lib/auth.ts), roles in src/lib/roles.ts.

## Commands (run from web/)
- `npm run dev` — next dev.
- `npm run build` — `next build`; the real gate (typecheck only; Next 16 no longer lints in build). `npm run lint` works (eslint.config.mjs points typescript-eslint at the TS 6 API from `@typescript/typescript6`, since it refuses TS 7) but reports a pre-existing backlog of ~51 errors / 13 warnings, mostly React Compiler `react-hooks/*` rules; not CI-gated.
- `npx tsc --noEmit` — typecheck.
- Unit tests: no `npm test`. `npm run test:<toc|markdown|mentions|roles|overlay|search|where|identity|guards|highlight|search-paging|multidto|scroll|paging|combine|presets|preset-paging|clipboard|selection|contact|analytics|analytics-report|activity|interaction|capabilities|remote-images|avatarcard|client-ip|optimize>` — per-file tsx scripts (src/lib/*.test.ts). They import prisma, so source env first:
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

## Analytics
- **Pageviews come from the Caddy access log**, ingested by `src/lib/analytics/ingest.ts` on a timer started in `src/instrumentation.ts` (every `ANALYTICS_INGEST_MINUTES`, default 10, 0 = off) plus a capped catch-up (1.5 s) when the dashboard loads. logrotate keeps only 7 days, so ingestion must never depend on someone opening the dashboard.
- **Re-reading log lines is safe.** `PageView_request_key` (unique, NULLS NOT DISTINCT, hand-written in migration 20261203020000) + `createMany({ skipDuplicates: true })` drop lines that copytruncate copied into the archive. Keep both if you touch ingest.
- **The dashboard aggregates in SQL** (`src/lib/analytics/report.ts`), bucketed in the viewer's time zone with a window starting at local midnight. Don't go back to loading rows into Node.
- **Read progress is one atomic upsert** (`recordSectionProgress`), and `durationMs` from the client is a delta since its previous report, not a running total.

## Archive search
`GET /api/search` (`src/app/api/search/route.ts`) serves the header search box; results render in the sidebar (`SearchResultsPanel`, state in `SearchPanelContext`, both mounted by `ReaderShell`). Keep these invariants:
- **Every filter runs in SQL.** `src/lib/searchWhere.ts` builds the whole WHERE (keywords, from:, mentions:, has:, dates, in:, character:); the scan budget only bounds the character-precedence pass — it is *not* a window that decides which messages are searchable. Filters applied in JS after a capped query was the bug that made `has:link` and `character:` silently search only the last month.
- **Results are full reader DTOs** (`mapMessagesToDtoMultiSection` in `src/lib/messages.ts`), each wrapped with the `sectionId`/`sectionName` the panel needs to navigate. `mapMessagesToDto(rows, sectionId)` keeps its single-section signature for the reader/editor; the multi-section path batches overlay loads per section set (`loadOverlaysForSections` in `src/lib/overlay.ts`) instead of one load per result, and resolves every override against the message's OWN section. `messages.multiSection.test.ts` asserts both paths produce identical DTOs for one section.
- **Paging is cursor + scan-and-fill** (`src/lib/searchPaging.ts`): `newest`/`oldest` use a keyset on `(createdAt, id)`, `reactions` counts because an aggregate cannot be a keyset. Either way the returned cursor points at the last row **examined**, not the last row returned, because the JS character-precedence pass can drop SQL matches — a cursor on the last returned row skips or repeats results. Skip cursors are absolute (add the rows examined in this request, or page 3 repeats page 2).
- **Sorting:** `sort=newest|oldest|reactions` on the request, and the same as a `sort:` token. A token in the box wins over the button; the client strips the token when the button changes so the two cannot disagree. `sortSearchResults` in `src/lib/searchQuery.ts` documents the ordering (the API orders in SQL).
- **Names resolve server-side.** `src/lib/searchIdentity.ts` turns `from:`/`mentions:`/`character:` tokens (username, display name, preset name, or id) into ids: case-insensitive substring, `_` treated as a space. Unresolved tokens come back in `unresolved` so the UI can say "No author named …". Free text deliberately does **not** match author names — people are found with `from:`.
- **Only messages in a session are searchable** (`sectionId: { not: null }`); messages without a section cannot be opened in the reader, so they are dropped from results too.
- **Indexes:** the `20260921040000_search_trigram_indexes` migration adds `pg_trgm` GIN indexes on `Message.content`, `Attachment.filename` and the author name columns — substring matching cannot use a btree index, and without them every keyword scans the whole table. On production pre-build them with `CREATE INDEX CONCURRENTLY` (the migration uses `IF NOT EXISTS` and is then a no-op).
- **Requests are guarded:** 60 s in-process page cache (keyed by query + sort + cursor), `Cache-Control: private, max-age=30`, and a 120-req/min per-IP token bucket (429) — paging costs one request per page turn, so the bucket is sized for that. Superseded (aborted) requests and page 2+ skip analytics.
- **The client never paints a stale result:** the runner in `SearchPanelContext` aborts the previous request, clears results on every keystroke, and drops any response whose sequence id is not current. A new query or sort clears the panel and shows only "Searching…"; a page turn keeps the visible page and shows a spinner in the footer.
- **`total` is an upper bound for `character:` searches** (precedence refinement drops rows), so the panel prints "Page N of ~M" for those.
- **Highlighting happens after markdown renders** (`src/lib/searchHighlightDom.ts`): the source cannot be tagged without changing what it renders as. Code blocks and inline code are skipped.
- Hidden-message filtering uses the `MessageContentOverride` relation (`contentOverride: { is: { hidden: true } }` family), not a `notIn` list of every hidden id.

## Conventions
- Resolve avatars/mentions/attachments server-side when building DTOs, never in the client.
- **Serve the small copy, keep the original.** `MessageAttachmentDto` carries `displayUrl` (what the grid paints), plus `videoUrl`/`posterUrl` for an animated image; `url` stays the original so the lightbox can offer it. `src/lib/imageDerivatives.ts` resolves these in one query per page load against `ImageDerivative`, and anything without a row falls back to the original — the reader never assumes a copy exists.
- **Uploads are compressed, not refused.** `src/lib/imageLimits.ts` + `imageCompress.ts` + `avatarUpload.ts`: an avatar up to `AVATAR_MAX_UPLOAD_BYTES` (25 MB default) is accepted, resized to `AVATAR_MAX_DIMENSION` (512 px), and stepped down in quality until it fits `AVATAR_MAX_BYTES`. Both the original and the small copy are stored. Only an image that cannot fit even squashed is rejected. Keep 512 in sync with the bot's backfill size so an uploaded avatar and an old one are served at the same quality.
- **One visibility rule.** `src/lib/messageVisibility.ts` (`visibleMessageWhere(role)`) is the only place that decides which messages a viewer may receive; the reader page, the editor page and the messages API all call it. Never rebuild that filter per page — a `notIn` list of every hidden id was the old shape. Rows loaded by id outside that query (reply parents in `buildMessageDtos`) go through `isHiddenFromViewer(role, override)` instead and become a "Message hidden" placeholder, so the DTO builders take the viewer's role.
- **A linked image is painted from the archive.** An embed card whose URL later dies still shows its picture or GIF: `src/lib/remoteImages.ts` (`loadRemoteImageMap`) looks the copy up by canonical URL at DTO time — the Discord proxy form included, since that is the copy that outlives the original — and `projectRawForClient` swaps the media URL for the MinIO one. When only a still was copied, the still is shown instead of the dead animation.
- **`raw` is projected before it is sent.** `projectRawForClient` in `src/lib/messages.ts` keeps only the keys the client reads (embeds, stickers, snapshots, interaction fields). It cut one measured page window from 292.9 KB to 167.4 KB.
- The reader's message body lives in `src/components/MessageContentView.tsx` (`MessageContentBody`, `MessageMedia`, `MessageEmbeds`, `MessageStickers`, `MessageReplyBar`) and is rendered by both `MessageList` and `SearchResultRow` — that is what keeps "search results look like the reader" true. Snapshots/forwarded blocks and anything stateful stay in `MessageList`.
- Never emit Discord CDN URLs (cdn.discordapp.com) for identity-critical images — they 404 permanently after avatar changes. Resolve through the MinIO cache (AvatarCache/EmojiCache/Attachment.storageKey/RemoteImage) via `getMinioUrl` (src/lib/utils.ts).
- Editor/admin routes write ONLY overlay tables (SpeakerOverride, EditEvent, …). Never write archive tables from the web app.
- A **character** is one `CharacterSplit` row per contiguous range, so one logical character can be several rows. The Separate Character tool normalizes the selection into consecutive runs of that user's messages (`src/lib/characterSelection.ts`) and posts `ranges[]` to `POST /api/editor/splits`; rows sharing `sectionId`+`discordUserId`+`nickname`+`avatarKey`+`characterPresetId` are treated as the same character by the PATCH/DELETE routes.
- The Separate Character tool is two cards: pick a mode, then fill in the character details (the messages are selected on the page, so the details card carries the only range summary). Holding **Shift** anywhere in the tool is a temporary range mode (the mode radios never move): first click anchors, hovering extends, a second click commits, and further ranges add to the selection instead of replacing it.
- Picking a session in the sidebar opens it at the top: the click clears that session's remembered position (`clearSharedSectionScroll`). Refresh, Back, search/`#msg-` jumps and the editor round-trip still restore where you were.
- Scroll-up paging is **level-triggered**, not `IntersectionObserver`: `shouldLoadOlder` (600 px, `src/lib/messagePaging.ts`) is re-checked on every scroll, after every commit that can open a gate, and on container resize. Keep the post-commit re-check — an edge-triggered observer loses the one event that matters when a load is refused while a restore is pending or a page is in flight, and the reader gets stranded at the top of the loaded window.
- **A server re-render never moves the reader.** The mounted list and its cursors are one unit: an incoming page may only replace them when it contains the row the reader is anchored on (`mayReplaceMountedList`), otherwise the window stays and the `?around=` restore refreshes the rows around the anchor. Both directions are gated the same way (`canLoadMore` mirrors `canLoadOlder`, and any same-section refresh arms the restore, not just the editor-save path), and `listEpoch` voids a page that straddles a replacement so a late response can never splice the session's start into a mid-session window. Where the reader opens: a sidebar click clears the snapshot (opens at the top), everything else restores.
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
