#!/usr/bin/env bash
set -euo pipefail

# Nightly logical backup of WorkSphere PostgreSQL (custom format + SHA-256).
# Usage: DATABASE_URL=postgresql://... BACKUP_DIR=/var/backups/worksphere ./infra/prod/backup.sh

: "${DATABASE_URL:?Set DATABASE_URL}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

mkdir -p "$BACKUP_DIR"
umask 077

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="$BACKUP_DIR/worksphere-${STAMP}.dump"

echo "Starting backup -> $OUT"
pg_dump --format=custom --no-owner --no-acl --dbname="$DATABASE_URL" --file="$OUT"
sha256sum "$OUT" > "${OUT}.sha256"

find "$BACKUP_DIR" -name 'worksphere-*.dump*' -type f -mtime +"$RETENTION_DAYS" -delete
echo "Backup complete: $OUT"
