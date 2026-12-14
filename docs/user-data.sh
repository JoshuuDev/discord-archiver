#!/usr/bin/env bash
#
# docs/user-data.sh — export or delete data about one Discord user.
#
# Usage (run from anywhere; resolves the repo root itself):
#   docs/user-data.sh <discordId>             Export everything known about the
#                                             user (fulfils a "Request Personal
#                                             Data" contact-form request).
#   docs/user-data.sh <discordId> --delete    Delete the user's data.
#
# What is DELETED (see docs/user-data-map.md for the full map + rationale):
#   AppUser, RolePreset (for the user), CharacterPreset (owned by them),
#   CharacterPresetUsage, SpeakerOverride/CharacterSplit/UserOverride (about
#   the user), AvatarCache row, and MinIO avatar
#   objects under users/{id}/ (best-effort).
# What is KEPT: the immutable archive (Message / MessageReaction / Attachment),
#   the EditEvent + RoleChangeLog audit trails, and admin actions they
#   performed (rows where they are merely createdById/authorId).
#
# Deletes run in a single transaction — any error rolls back everything.
# Run without --delete for a read-only export.
#
set -euo pipefail
cd "$(dirname "$0")/.."

ID="${1:-}"
MODE="${2:-export}"

if [[ ! "$ID" =~ ^[0-9]{10,25}$ ]]; then
  echo "usage: docs/user-data.sh <discordId> [--delete]" >&2
  exit 2
fi
if [[ "$MODE" != "export" && "$MODE" != "--delete" ]]; then
  echo "usage: docs/user-data.sh <discordId> [--delete]" >&2
  exit 2
fi

psql() {
  docker compose exec -T postgres psql -X -U discord -d discord_archive \
    -v ON_ERROR_STOP=1 -c "$1"
}

section() { echo; echo "### $1"; }

if [[ "$MODE" == "export" ]]; then
  echo "=== Data export for Discord user $ID ==="

  section "Account (AppUser)"
  psql "SELECT id, username, \"displayName\", \"avatarUrl\", \"bannerUrl\", role, \"firstSignInAt\", \"lastSignInAt\", \"createdAt\" FROM \"AppUser\" WHERE id = '$ID';"

  section "Role preset for this user (RolePreset.discordUserId)"
  psql "SELECT id, role, note, \"createdById\", \"createdAt\", \"revokedAt\", \"consumedAt\" FROM \"RolePreset\" WHERE \"discordUserId\" = '$ID';"

  section "Private character presets owned (CharacterPreset.ownerId)"
  psql "SELECT id, name, note, pinned, \"createdAt\", \"deletedAt\" FROM \"CharacterPreset\" WHERE \"ownerId\" = '$ID' ORDER BY \"createdAt\";"

  section "Preset usage stats (CharacterPresetUsage.userId)"
  psql "SELECT \"presetId\", \"useCount\", \"lastUsedAt\" FROM \"CharacterPresetUsage\" WHERE \"userId\" = '$ID' ORDER BY \"lastUsedAt\" DESC;"

  section "Speaker overrides about this user (SpeakerOverride.discordUserId)"
  psql "SELECT id, \"sectionId\", nickname, \"avatarKey\", \"createdById\", \"createdAt\", \"deletedAt\" FROM \"SpeakerOverride\" WHERE \"discordUserId\" = '$ID';"

  section "Character splits about this user (CharacterSplit.discordUserId)"
  psql "SELECT id, \"sectionId\", nickname, \"createdById\", \"createdAt\", \"deletedAt\" FROM \"CharacterSplit\" WHERE \"discordUserId\" = '$ID';"

  section "Legacy overrides (UserOverride.discordUserId)"
  psql "SELECT id, \"sectionId\", nickname, \"avatarKey\" FROM \"UserOverride\" WHERE \"discordUserId\" = '$ID';"

  section "Cached avatar (AvatarCache.userId)"
  psql "SELECT \"avatarHash\", \"isAnimated\", \"storageKey\", \"fetchError\", \"fetchedAt\" FROM \"AvatarCache\" WHERE \"userId\" = '$ID';"

  section "Edit events authored (EditEvent.authorId — audit, kept on delete)"
  psql "SELECT count(*) AS total FROM \"EditEvent\" WHERE \"authorId\" = '$ID';"
  psql "SELECT id, \"sectionId\", type, \"entityType\", summary, \"createdAt\" FROM \"EditEvent\" WHERE \"authorId\" = '$ID' ORDER BY \"createdAt\" DESC LIMIT 10;"

  section "Role changes (RoleChangeLog — audit, kept on delete)"
  psql "SELECT count(*) AS total FROM \"RoleChangeLog\" WHERE \"targetId\" = '$ID' OR \"actorId\" = '$ID';"
  psql "SELECT \"targetId\", \"fromRole\", \"toRole\", \"actorId\", reason, \"createdAt\" FROM \"RoleChangeLog\" WHERE \"targetId\" = '$ID' OR \"actorId\" = '$ID' ORDER BY \"createdAt\" DESC LIMIT 10;"

  section "Archived messages authored (Message.authorId — immutable, never deleted)"
  psql "SELECT count(*) AS total, min(\"createdAt\") AS first_message, max(\"createdAt\") AS last_message FROM \"Message\" WHERE \"authorId\" = '$ID';"
  psql "SELECT id, \"channelId\", \"createdAt\", left(content, 120) AS preview FROM \"Message\" WHERE \"authorId\" = '$ID' ORDER BY \"createdAt\" DESC LIMIT 3;"

  section "Reactions by this user (MessageReaction.userId — immutable)"
  psql "SELECT count(*) AS total FROM \"MessageReaction\" WHERE \"userId\" = '$ID';"

  section "Attachments on their messages (immutable)"
  psql "SELECT count(*) AS files, coalesce(sum(size), 0) AS bytes FROM \"Attachment\" a JOIN \"Message\" m ON m.id = a.\"messageId\" WHERE m.\"authorId\" = '$ID';"

  echo
  echo "Export complete. Archive tables are immutable and are NOT deleted by --delete."
  exit 0
fi

# ---- delete mode ----
echo "=== Deleting data about Discord user $ID ==="
psql "
BEGIN;
DELETE FROM \"CharacterPresetUsage\" WHERE \"userId\" = '$ID';
DELETE FROM \"CharacterPreset\" WHERE \"ownerId\" = '$ID';
DELETE FROM \"SpeakerOverride\" WHERE \"discordUserId\" = '$ID';
DELETE FROM \"CharacterSplit\" WHERE \"discordUserId\" = '$ID';
DELETE FROM \"UserOverride\" WHERE \"discordUserId\" = '$ID';
DELETE FROM \"RolePreset\" WHERE \"discordUserId\" = '$ID';
DELETE FROM \"AvatarCache\" WHERE \"userId\" = '$ID';
DELETE FROM \"AppUser\" WHERE id = '$ID';
COMMIT;
"

# Best-effort MinIO cleanup: cached avatar images under users/{id}/
NETWORK="$(docker inspect "$(docker compose ps -q postgres)" -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' | awk '{print $1}')"
ROOT_USER="$(grep -E '^MINIO_ROOT_USER=' .env | head -1 | cut -d= -f2- | tr -d '\"')"
ROOT_PASS="$(grep -E '^MINIO_ROOT_PASSWORD=' .env | head -1 | cut -d= -f2- | tr -d '\"')"
if [[ -n "$NETWORK" && -n "$ROOT_USER" && -n "$ROOT_PASS" ]]; then
  if docker run --rm --network "$NETWORK" \
      -e "MC_HOST_local=http://$ROOT_USER:$ROOT_PASS@storage:9000" \
      pgsty/mc:latest rm --recursive --force "local/avatars/users/$ID/" >/dev/null 2>&1; then
    echo "MinIO: removed cached avatar objects for users/$ID/ (if any)"
  else
    echo "MinIO: cleanup skipped (no objects or mc unavailable) — non-fatal"
  fi
else
  echo "MinIO: cleanup skipped (could not read credentials/network) — non-fatal"
fi

echo "Deletion complete. Archive tables and audit trails were intentionally kept."
