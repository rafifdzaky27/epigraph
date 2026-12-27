#!/usr/bin/env bash
# restore.sh test            restores the newest snapshot into a temporary folder and compares it
#                            with its own manifest. Changes no data. The weekly timer runs this.
# restore.sh apply <id>      replaces the live data with a snapshot ("latest" or an id). Stop the app
#                            first. The old data is moved aside, never removed.
# Needs the variables of /etc/epigraph-backup/env. The offsite repository is used when set.
set -euo pipefail
umask 077
mode="${1:?usage: restore.sh test | restore.sh apply <snapshot-id>}"
: "${RESTIC_REPOSITORY:?}" "${RESTIC_PASSWORD_FILE:?}" "${DATA_DIR:?}" "${STAGE_DIR:?}"
repo="${RESTIC_OFFSITE_REPOSITORY:-$RESTIC_REPOSITORY}"
case "$mode" in
  test) snapshot=latest ;;
  apply) snapshot="${2:?usage: restore.sh apply <snapshot-id>}" ;;
  *) echo "unknown mode: $mode" >&2; exit 64 ;;
esac
mkdir -p "$STAGE_DIR"
exec 9>"$STAGE_DIR/../backup.lock"
flock -w 1800 9
work="$(mktemp -d "$STAGE_DIR/../restore.XXXXXX")"
trap 'rm -rf "${work:?}"' EXIT
work="$(cd "$work" && pwd)"
r=(restic -r "$repo" --password-file "$RESTIC_PASSWORD_FILE")

if [ "$mode" = test ]; then
  when="$("${r[@]}" snapshots --host epigraph --tag nightly --latest 1 --json | grep -o '"time":"[^"]*"' | tail -1 | cut -d'"' -f4)"
  [ -n "$when" ] || { echo "no snapshot" >&2; exit 1; }
  age=$((($(date +%s) - $(date -d "$when" +%s)) / 3600))
  [ "$age" -le "${MAX_AGE_HOURS:-36}" ] || { echo "stale: ${age}h old" >&2; exit 2; }
fi

# The filters matter for "latest": they keep a foreign snapshot in the same repository out.
"${r[@]}" restore "$snapshot" --quiet --host epigraph --tag nightly --target "$work"
stage="$work$STAGE_DIR"
data="$work$DATA_DIR"
"$(dirname "$0")/db-manifest.sh" "$stage/epigraph.db" | diff "$stage/tables.txt" - ||
  { echo "row counts differ" >&2; exit 1; }
if [ -s "$stage/files.txt" ]; then (cd "$data" && sha256sum --quiet -c "$stage/files.txt"); fi

if [ "$mode" = test ]; then
  echo "restore test ok: $(wc -l <"$stage/tables.txt") tables, $(wc -l <"$stage/files.txt") files"
  touch "$DATA_DIR/backup-test-ok"
  exit 0
fi

# Devices ask for what changed since the number they know, which can be higher than the one in the backup. A
# jump past every number that was ever given out makes each device load everything again.
db="$stage/epigraph.db"
renumber="UPDATE users SET rev = rev + 1000000;"
while IFS= read -r table; do
  renumber+=" UPDATE \"$table\" SET rev = (SELECT u.rev FROM users u WHERE u.id = \"$table\".owner_id);"
done < <(sqlite3 "$db" "SELECT t.name FROM sqlite_schema t JOIN pragma_table_info(t.name) c
  WHERE t.type = 'table' AND t.name <> 'users' AND c.name = 'rev'")
sqlite3 -bail "$db" "BEGIN; $renumber COMMIT;"

aside="$DATA_DIR/../data.before-$(date +%F-%H%M%S)"
mkdir -m 700 "$aside"
# Contents are moved, not the folder, which the container mounts. Old -wal and -shm files go with them.
find "$DATA_DIR" -mindepth 1 -maxdepth 1 -exec mv -t "$aside" {} +
mv "$stage/epigraph.db" "$DATA_DIR/epigraph.db"
if [ -d "$data/files" ]; then mv "$data/files" "$DATA_DIR/files"; else mkdir "$DATA_DIR/files"; fi
for name in backup-ok backup-test-ok; do
  if [ -e "$aside/$name" ]; then cp -p "$aside/$name" "$DATA_DIR/$name"; fi
done
echo "restored $snapshot. Previous data: $aside"
