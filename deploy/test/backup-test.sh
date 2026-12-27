#!/usr/bin/env bash
# Tests backup.sh and restore.sh on a throwaway database made from the real migrations.
# Runs in a disposable Ubuntu container: deploy/test/backup-test.sh
set -euo pipefail
if [ "${1:-}" != inside ]; then
  root="$(cd "$(dirname "$0")/../.." && pwd)"
  exec docker run --rm -v "$root/deploy:/deploy:ro" -v "$root/apps/server/migrations:/migrations:ro" \
    ubuntu:24.04 bash -c 'apt-get update -qq && apt-get install -qq -y restic sqlite3 >/dev/null && /deploy/test/backup-test.sh inside'
fi

base="$(mktemp -d)"
export RESTIC_REPOSITORY="$base/repo" RESTIC_PASSWORD_FILE="$base/password" RESTIC_CACHE_DIR="$base/cache"
export DATA_DIR="$base/data" STAGE_DIR="$base/backup/stage"
mkdir -p "$DATA_DIR/files" "$base/backup"
echo throwaway >"$RESTIC_PASSWORD_FILE"
restic init --quiet
db="$DATA_DIR/epigraph.db"
for migration in /migrations/*.sql; do sqlite3 -bail "$db" <"$migration"; done
sqlite3 "$db" 'PRAGMA journal_mode=WAL' >/dev/null
sqlite3 "$db" "CREATE TABLE probe (value TEXT); INSERT INTO probe VALUES ('kept')"
sqlite3 "$db" "INSERT INTO users (id, email, name, rev, created_at) VALUES ('u', 'reader@localhost', 'Reader', 5, '');
  INSERT INTO settings (id, owner_id, rev) VALUES ('s', 'u', 3)"
echo picture >"$DATA_DIR/files/one"
echo partial >"$DATA_DIR/files/two.tmp"

fail() { echo "FAIL: $1" >&2; exit 1; }
/deploy/backup.sh >/dev/null
[ -e "$DATA_DIR/backup-ok" ] || fail "a good backup left no mark"
/deploy/restore.sh test >/dev/null || fail "restore test of a good backup"
[ -e "$DATA_DIR/backup-test-ok" ] || fail "a good restore test left no mark"

sqlite3 "$db" "UPDATE probe SET value = 'changed'"
rm "$DATA_DIR/files/one"
/deploy/restore.sh apply latest >/dev/null || fail "apply"
[ "$(sqlite3 "$db" 'SELECT value FROM probe')" = kept ] || fail "row not restored"
[ "$(sqlite3 "$db" 'SELECT u.rev, s.rev FROM users u, settings s')" = '1000005|1000005' ] || fail "revs not raised"
[ "$(cat "$DATA_DIR/files/one")" = picture ] || fail "file not restored"
[ -e "$DATA_DIR/backup-ok" ] || fail "the restore lost the mark of the last backup"
[ ! -e "$DATA_DIR/files/two.tmp" ] || fail "temporary file was backed up"
[ "$(sqlite3 "$base"/data.before-*/epigraph.db 'SELECT value FROM probe')" = changed ] || fail "old data not kept"

count() { restic snapshots --json | grep -o '"short_id"' | wc -l; }
# Rotation keeps the newest snapshot of a day and, while history is short, the oldest one.
/deploy/backup.sh >/dev/null
/deploy/backup.sh >/dev/null
[ "$(count)" = 2 ] || fail "rotation did not remove the snapshot in between"

before="$(count)"
rm "$DATA_DIR/backup-ok" "$DATA_DIR/backup-test-ok"
dd if=/dev/zero of="$db" bs=1 count=64 seek=100 conv=notrunc status=none
if /deploy/backup.sh >/dev/null 2>&1; then fail "damaged database was accepted"; fi
[ ! -e "$DATA_DIR/backup-ok" ] || fail "a failed backup left a mark"
[ "$(count)" = "$before" ] || fail "damaged database made a snapshot"

if MAX_AGE_HOURS=-1 /deploy/restore.sh test >/dev/null 2>&1; then fail "stale snapshot was accepted"; fi
[ ! -e "$DATA_DIR/backup-test-ok" ] || fail "a failed restore test left a mark"
echo "backup and restore test ok"
