#!/usr/bin/env bash
# Runs setup-server.sh twice in a disposable Ubuntu container (systemd is replaced by a stub), then one
# backup and restore test as the backup user.
set -euo pipefail
if [ "${1:-}" != inside ]; then
  root="$(cd "$(dirname "$0")/../.." && pwd)"
  exec docker run --rm -v "$root/deploy:/deploy:ro" ubuntu:24.04 /deploy/test/setup-test.sh inside
fi

fail() { echo "FAIL: $1" >&2; exit 1; }
printf '#!/bin/sh\nexit 0\n' >/usr/local/bin/systemctl
chmod +x /usr/local/bin/systemctl
mkdir -p /etc/systemd/system
useradd -m deployer

/deploy/setup-server.sh deployer >/dev/null 2>&1 || fail "first run"
secret="$(sha256sum /opt/epigraph/searxng.env /etc/epigraph-backup/restic-password)"
echo 'PUBLIC_URL=kept' >/opt/epigraph/access.env
/deploy/setup-server.sh deployer >/dev/null 2>&1 || fail "second run"
[ "$(sha256sum /opt/epigraph/searxng.env /etc/epigraph-backup/restic-password)" = "$secret" ] || fail "secrets replaced"
[ "$(cat /opt/epigraph/access.env)" = 'PUBLIC_URL=kept' ] || fail "settings replaced"
[ "$(stat -c '%a %U' /opt/epigraph/tunnel.env)" = "600 deployer" ] || fail "settings file mode"

as_backup() { runuser -u epigraph -- sh -c "set -a; . /etc/epigraph-backup/env; $1"; }
as_backup 'sqlite3 /srv/epigraph/data/epigraph.db "CREATE TABLE probe (value TEXT)"'
as_backup /opt/epigraph/backup.sh >/dev/null || fail "backup as the backup user"
as_backup '/opt/epigraph/restore.sh test' >/dev/null || fail "restore test as the backup user"
echo "setup test ok"
