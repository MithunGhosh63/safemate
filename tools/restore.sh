#!/bin/sh
# Restore a SafeMate backup into a database (replaces what is there).
#   PGHOST=... PGUSER=safemate PGPASSWORD=... PGDATABASE=safemate sh tools/restore.sh backups/safemate-YYYYMMDD-HHMMSS.dump
# Stop the app first, and start it again with the SAME APP_SECRET the backup was made with.
set -eu
FILE="${1:?usage: restore.sh <backup.dump>}"
: "${PGDATABASE:?set PGDATABASE (and PGHOST, PGUSER, PGPASSWORD)}"
[ -f "$FILE" ] || { echo "no such file: $FILE" >&2; exit 1; }

pg_restore --list "$FILE" > /dev/null      # refuses a damaged file before touching the database
pg_restore --clean --if-exists --no-owner --no-privileges --single-transaction --dbname "$PGDATABASE" "$FILE"
echo "[restore] ok from $FILE"
