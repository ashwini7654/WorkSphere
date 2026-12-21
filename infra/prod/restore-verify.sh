#!/usr/bin/env bash
set -euo pipefail

# Restores a WorkSphere backup into a temporary database to verify recoverability.
# Usage: ADMIN_DB_URL=postgresql://postgres:...@host/postgres ./infra/prod/restore-verify.sh backups/worksphere-XXXX.dump

DUMP_FILE="${1:?Usage: restore-verify.sh <path-to-dump>}"
: "${ADMIN_DB_URL:?Set ADMIN_DB_URL pointing to an admin maintenance database}"

if [ -f "${DUMP_FILE}.sha256" ]; then
  sha256sum --check "${DUMP_FILE}.sha256"
fi

VERIFY_DB="worksphere_verify_$(date -u +%s)"
cleanup() {
  psql "$ADMIN_DB_URL" -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"$VERIFY_DB\";" >/dev/null 2>&1 || true
}
trap cleanup EXIT

psql "$ADMIN_DB_URL" -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"$VERIFY_DB\";"
VERIFY_URL="${ADMIN_DB_URL%/*}/${VERIFY_DB}"

pg_restore --single-transaction --no-owner --no-acl --dbname="$VERIFY_URL" "$DUMP_FILE"

TABLE_COUNT="$(psql "$VERIFY_URL" -Atc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';")"
echo "Restore verified: $TABLE_COUNT public tables restored into temporary DB $VERIFY_DB (dropped on exit)."
