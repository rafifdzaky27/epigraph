#!/usr/bin/env bash
# Run once on the server, with sudo, from a copy of the deploy folder. Safe to run again:
# existing settings, passwords, data and backups are left alone.
# Usage: sudo ./setup-server.sh <login-user-that-deploys>
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run with sudo" >&2; exit 1; }
operator="${1:?usage: sudo ./setup-server.sh <login-user-that-deploys>}"
here="$(cd "$(dirname "$0")" && pwd)"
id "$operator" >/dev/null

owner="$(getent passwd 10001 | cut -d: -f1 || true)"
if [ -n "$owner" ] && [ "$owner" != epigraph ]; then
  echo "user id 10001 is already used by $owner" >&2
  exit 1
fi
[ -n "$owner" ] || useradd -u 10001 -M -s /usr/sbin/nologin epigraph

apt-get update
apt-get install -y restic sqlite3 rclone curl openssl

install -d -o epigraph -g epigraph -m 700 /srv/epigraph /srv/epigraph/{data,claude,codex,backup,backup/stage} \
  /etc/epigraph-backup
install -d -o "$operator" -g "$(id -gn "$operator")" -m 755 /opt/epigraph /opt/epigraph/searxng
cd /opt/epigraph

create() { # file, content
  [ -e "$1" ] || install -o "$operator" -g "$(id -gn "$operator")" -m 600 /dev/null "$1"
  [ -s "$1" ] || printf '%s' "$2" >"$1"
}
create access.env $'AUTH_MODE=access\nPUBLIC_URL=\nACCESS_TEAM_DOMAIN=\nACCESS_AUDIENCE=\nACCESS_SYNC_AUDIENCE=\n'
create workers-ai.env $'CLOUDFLARE_ACCOUNT_ID=\nCLOUDFLARE_AI_TOKEN=\n'
create tunnel.env $'TUNNEL_TOKEN=\n'
create searxng.env "SEARXNG_SECRET=$(openssl rand -hex 32)"$'\n'

for script in backup.sh db-manifest.sh restore.sh watchdog.sh activate.sh; do
  install -o "$operator" -m 755 "$here/$script" "/opt/epigraph/$script"
done

env_file=/etc/epigraph-backup/env
if [ ! -e "$env_file" ]; then
  install -o epigraph -g epigraph -m 600 "$here/backup.env.example" "$env_file"
fi
password=/etc/epigraph-backup/restic-password
if [ ! -e "$password" ]; then
  runuser -u epigraph -- sh -c "umask 077; openssl rand -base64 36 > $password"
fi
# A password that was put there by hand on a replacement server must be readable by the backup user.
chown epigraph:epigraph "$password"
chmod 600 "$password"
runuser -u epigraph -- sh -c "set -a; . $env_file; restic cat config >/dev/null 2>&1 || restic init"

install -m 644 "$here"/units/epigraph-* /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now epigraph-backup.timer epigraph-restore-test.timer epigraph-watchdog.timer
echo "setup ok. Fill in the files in /opt/epigraph, then run deploy.sh on the laptop."
