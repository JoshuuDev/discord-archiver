# User Data Map — retrieval & deletion runbook

Where data about a person lives in the Discord Archiver stack, and how to retrieve or
delete it. Written 2026-08-11 to support contact-form personal-data and
deletion requests. Everything below keys on the **Discord user ID (snowflake)**.

> **There is a script for this now:** `docs/user-data.sh <discordId>` exports
> everything about a user; `docs/user-data.sh <discordId> --delete` removes
> their data (same rules as below: overlay/account data deleted in one
> transaction, archive + audit trails kept, MinIO avatars best-effort).

## Storage locations

| Store | Where | Contents |
|---|---|---|
| PostgreSQL | `postgres_data` volume, db `discord_archive` | All tables below |
| Object storage | `storage_data` volume (Versity S3 Gateway), buckets `avatars` + `attachments` | Cached avatars `users/{userId}/{uuid}{ext}`, message attachments `messages/{messageId}/{uuid}{ext}`, uploaded preset/override avatars (keys in `avatarKey`/`storageKey` columns), copies of images a message only linked to `remote/{sha256}{ext}` |
| Caddy logs | `./caddy-logs/` | IPs/timestamps of web requests (transient log data) |
| Contact form | — | Emails via Resend (3rd-party provider); **nothing stored** in our systems |

## Tables by category

### 1. Account & profile (user-owned, deletable)
- **`AppUser`** — the account row: `id` (Discord snowflake), `username`,
  `displayName`, `avatarUrl`, `bannerUrl`, `role`, `settings` (JSON prefs),
  `firstSignInAt`, `lastSignInAt`. One row per signed-in user.
- **`RolePreset`** — pre-assigned role for a `discordUserId` (created by an
  admin, `createdById`).

### 2. Overlay / editor data (user-authored, deletable; archive untouched)
- **`CharacterPreset`** — private presets where `ownerId` = user;
  `createdById`/`updatedById` also reference editors. Soft-deleted
  (`deletedAt`), not hard-deleted, today.
- **`CharacterPresetUsage`** — per-user preset usage stats (`userId`).
- **`SpeakerOverride`** — display overrides keyed by `discordUserId` (the
  person being overridden); `createdById`/`updatedById` = editor who made it.
  Scope is `sectionId` (one section), `chapterId` (one campaign/chapter) or
  neither (global).
- **`CharacterSplit`** — same shape as SpeakerOverride.
- **`MessageContentOverride`** — admin edits/hides (`createdById`,
  `updatedById`).
- **`UserOverride`** — legacy nickname/avatar overrides (`discordUserId`).
- **`EditEvent`** — audit trail (`authorId`, plus `payloadBefore/After` JSON
  which can contain user content). Recommended to KEEP for accountability.

### 3. Archive — IMMUTABLE by design, NOT deleted on request
- **`Message`** — `authorId`, `authorUsername`, `authorDisplayName`,
  `authorAvatarUrl` are snapshots captured at extraction; `content`/`raw`
  contain the user's messages. Part of the permanent historical record;
  the privacy policy states archive content generally remains visible.
- **`MessageReaction`** — `userId`, `username` per reaction.
- **`Attachment`** — message-scoped (MinIO bytes under the message id).
- **`AvatarCache`** — `userId` → cached avatar MinIO key (one row per user).
- **`RemoteImage`** — canonical URL → cached copy of an image a message only linked to (pasted link or embed card, the Discord proxy form included). A row with no `storageKey` records a URL that no longer answers anywhere.
- Extraction/reader tables with no personal data: `Guild`, `Channel`,
  `Section`, `Chapter`, `EmojiCache`, `ExtractionJob`, `SectionOverlayMeta`,
  `GlobalOverlayMeta`.

## Retrieval (data export for "Request Personal Data")

For a Discord ID `U` (run via `docker compose exec -T postgres psql -U discord -d discord_archive -c "…"`):

```sql
-- Account
SELECT * FROM "AppUser" WHERE id = 'U';
-- Everything referencing the user (overlay)
SELECT 'SpeakerOverride' AS t, * FROM "SpeakerOverride" WHERE "discordUserId" = 'U'
UNION ALL SELECT 'CharacterPreset', * FROM "CharacterPreset" WHERE "ownerId" = 'U';
SELECT * FROM "CharacterPresetUsage" WHERE "userId" = 'U';
-- Archived messages authored by the user (content + attachments + reactions)
SELECT * FROM "Message" WHERE "authorId" = 'U' ORDER BY "createdAt";
SELECT * FROM "MessageReaction" WHERE "userId" = 'U';
```

Plus MinIO: list `avatars/users/{U}/` (use `mc` in the `minio` container) and
any `avatarKey` objects referenced by the user's presets/overrides.

## Deletion (for "Delete My Data")

Decide per category — recommended defaults:

1. **Account row** (hard delete): `DELETE FROM "AppUser" WHERE id = 'U';`
   (next sign-in recreates it; role resets unless preset exists).
2. **Usage stats**: `DELETE FROM "CharacterPresetUsage" WHERE "userId" = 'U';`
3. **Private presets**: `DELETE FROM "CharacterPreset" WHERE "ownerId" = 'U';`
   (soft-delete via `deletedAt` is the current UI path — hard delete is
   equivalent for this purpose) — also delete their MinIO avatar objects.
4. **Overrides/splits naming the user**: `SpeakerOverride` / `CharacterSplit`
   where `discordUserId = 'U'` (restores Discord avatars/names in the reader).
5. **MinIO avatars**: delete `avatars/users/{U}/…` objects (and the
   `AvatarCache` row) — the reader falls back gracefully.
7. **KEEP**: `EditEvent` audit trail, `RoleChangeLog`, archive tables
   (immutable by design), and `MessageContentOverride`/`RolePreset` created
   by the user (admin actions — audit value).

After any deletion, restart-free: the reader resolves overrides per page
load, so changes apply immediately.

## Contact-form requests

The contact form's "Request Personal Data" / "Delete My Data" types require
Discord sign-in and email the operator the visitor's Discord ID, username,
display name, email, and role alongside the message (see
`web/src/lib/contact.ts`). The operator then runs `docs/user-data.sh
<discordId>` to export, or `<discordId> --delete` to delete. Emails are the
only copy of the request — keep them for the response SLA; they are not
stored in the database.

## Raw SQL gotcha

Prisma's `@updatedAt` columns have **no SQL default** — a raw `INSERT` into
`AppUser`, `CharacterPreset`, `SpeakerOverride`, `CharacterSplit`,
`UserOverride`, or `AvatarCache` must supply `"updatedAt"` explicitly
(e.g. `now()`), or the insert fails with a NOT NULL violation.
