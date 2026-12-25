#!/usr/bin/env bash
# Integrity checks, then "table|rows" for every table. Fails on any damage.
set -euo pipefail
db="${1:?usage: db-manifest.sh <database>}"
[ "$(sqlite3 -readonly "$db" 'PRAGMA integrity_check')" = ok ] || { echo "integrity_check failed" >&2; exit 1; }
[ -z "$(sqlite3 -readonly "$db" 'PRAGMA foreign_key_check')" ] || { echo "foreign_key_check failed" >&2; exit 1; }
tables="$(sqlite3 -readonly "$db" "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")"
[ -n "$tables" ] || { echo "no tables" >&2; exit 1; }
while IFS= read -r t; do echo "$t|$(sqlite3 -readonly "$db" "SELECT count(*) FROM \"$t\"")"; done <<<"$tables"
