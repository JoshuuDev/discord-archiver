#!/usr/bin/env bash
# One-time copy of every object from the old MinIO container to the new
# `storage` service (Versity S3 Gateway). Safe to run more than once: later
# runs only copy objects that are missing on the new side, and nothing is
# ever deleted from either side.
#
# Run from the repo root on the server, with .env present:
#
#   1. git pull                                    # compose now has `storage`, not `minio`
#   2. docker compose up -d storage createbuckets  # old minio keeps running untouched
#   3. bash docs/migrate-minio-to-storage.sh       # bulk copy, while the site still uses MinIO
#   4. docker compose up -d --build bot web caddy  # switch the app to `storage` (short blip)
#   5. bash docs/migrate-minio-to-storage.sh       # catch-up pass for uploads made during 3-4
#   6. check the site, then later: docker stop <old minio container>
#      (the minio_data volume stays until it is removed by hand)
#
# Overrides: NETWORK (compose network), SRC_HOST (old MinIO host on that
# network, default minio), DST_HOST (default storage).
set -euo pipefail
cd "$(dirname "$0")/.."

env_get() { grep -E "^$1=" .env | head -1 | cut -d= -f2- | tr -d '"'; }
USER_KEY="$(env_get MINIO_ROOT_USER)"
PASS_KEY="$(env_get MINIO_ROOT_PASSWORD)"
[ -n "$USER_KEY" ] && [ -n "$PASS_KEY" ] || { echo "MINIO_ROOT_USER/PASSWORD missing from .env" >&2; exit 1; }

if [ -z "${NETWORK:-}" ]; then
  cid="$(docker compose ps -q storage)"
  [ -n "$cid" ] || { echo "storage service is not running (step 2)" >&2; exit 1; }
  NETWORK="$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}}{{end}}' "$cid")"
fi
SRC_HOST="${SRC_HOST:-minio}"
DST_HOST="${DST_HOST:-storage}"

docker run --rm --network "$NETWORK" \
  -e "MC_HOST_src=http://$USER_KEY:$PASS_KEY@$SRC_HOST:9000" \
  -e "MC_HOST_dst=http://$USER_KEY:$PASS_KEY@$DST_HOST:9000" \
  --entrypoint sh pgsty/mc:latest -c '
    set -e
    for b in attachments avatars; do
      mc mb --ignore-existing "dst/$b" >/dev/null
      echo "== $b: copying"
      mc mirror --quiet "src/$b" "dst/$b"
      s=$(mc ls --recursive "src/$b" | wc -l)
      d=$(mc ls --recursive "dst/$b" | wc -l)
      echo "== $b: $s objects in MinIO, $d in storage"
      [ "$d" -ge "$s" ] || { echo "!! $b: storage has fewer objects than MinIO" >&2; exit 1; }
    done
    echo "All objects copied."
  ' 2>&1 | grep -v 'mm-source-mtime'
# mc reports every object that is already on the storage side as an
# "mm-source-mtime ... Overwrite not allowed" error and skips it. That is the
# wanted behaviour on a re-run, so those lines are filtered out above.
