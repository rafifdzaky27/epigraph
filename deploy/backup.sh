#!/usr/bin/env bash
# Consistent SQLite copy + files + manifest into restic, rotation, then a copy to the offsite repository.
# Copying epigraph.db alone would be unsafe: committed data may still be in the -wal file.
set -euo pipefail
umask 077
: "${RESTIC_REPOSITORY:?}" "${RESTIC_PASSWORD_FILE:?}" "${DATA_DIR:?}" "${STAGE_DIR:?}"
mkdir -p "$STAGE_DIR"
exec 9>"$STAGE_DIR/../backup.lock"
flock -w 1800 9

[ -f "$DATA_DIR/epigraph.db" ] || { echo "no database yet, nothing to back up"; exit 0; }
mkdir -p "$DATA_DIR/files"
rm -f "${STAGE_DIR:?}/epigraph.db" # VACUUM INTO refuses to overwrite
# Database first, files second: every file named in the copy already exists on disk.
sqlite3 -bail -cmd '.timeout 30000' "$DATA_DIR/epigraph.db" "VACUUM INTO '$STAGE_DIR/epigraph.db'"
# Verification: a damaged copy stops here and never becomes a snapshot.
"$(dirname "$0")/db-manifest.sh" "$STAGE_DIR/epigraph.db" >"$STAGE_DIR/tables.txt"
(cd "$DATA_DIR" && find files -type f ! -name '*.tmp' -print0 | sort -z | xargs -0 -r sha256sum) >"$STAGE_DIR/files.txt"

# shellcheck disable=SC2054 # the comma belongs to the value of --group-by
keep=(--host epigraph --tag nightly --group-by host,tags --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune)
restic backup --quiet --host epigraph --tag nightly --exclude '*.tmp' "$STAGE_DIR" "$DATA_DIR/files"
restic forget --quiet "${keep[@]}"
if [ -n "${RESTIC_OFFSITE_REPOSITORY:-}" ]; then
  off=(restic -r "$RESTIC_OFFSITE_REPOSITORY" --password-file "$RESTIC_PASSWORD_FILE")
  "${off[@]}" copy --quiet --from-repo "$RESTIC_REPOSITORY" --from-password-file "$RESTIC_PASSWORD_FILE"
  "${off[@]}" forget --quiet "${keep[@]}"
fi
# Epigraph warns its reader when this gets old.
touch "$DATA_DIR/backup-ok"
echo "backup ok"
