#!/bin/sh
# SafeMate database backup: one compressed pg_dump file, old ones removed after BACKUP_KEEP_DAYS.
# Runs every 24 h in the "backup" service of docker-compose.yml, or by hand:
#   PGHOST=127.0.0.1 PGUSER=safemate PGPASSWORD=... PGDATABASE=safemate BACKUP_DIR=./backups sh tools/backup.sh
#
# Phone numbers inside are encrypted with a key derived from APP_SECRET. Keep APP_SECRET
# somewhere safe and separate (a password manager): a backup restored without it has no numbers.
set -eu

DIR="${BACKUP_DIR:-/backups}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
: "${PGDATABASE:?set PGDATABASE (and PGHOST, PGUSER, PGPASSWORD)}"

mkdir -p "$DIR"
umask 077                                   # backups readable by their owner only
STAMP="$(date -u +%Y%m%d-%H%M%S)"
FILE="$DIR/safemate-$STAMP.dump"

# custom format = compressed, and pg_restore can restore all or part of it
pg_dump --format=custom --no-owner --no-privileges --file "$FILE.partial"
mv "$FILE.partial" "$FILE"                 # a half-written file never looks like a backup

find "$DIR" -name 'safemate-*.dump' -type f -mtime +"$KEEP_DAYS" -delete
echo "[backup] ok $FILE ($(du -h "$FILE" | cut -f1)), keeping $KEEP_DAYS days"
