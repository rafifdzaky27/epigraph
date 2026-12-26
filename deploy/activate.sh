#!/usr/bin/env bash
# Runs on the server, started by deploy.sh. The image epigraph:<sha> must already be loaded.
# Also the manual rollback: /opt/epigraph/activate.sh <older-sha>
# Migrations run when the app starts and only add, so the previous image works on the newer schema.
set -euo pipefail
new="${1:?usage: activate.sh <git-sha>}"
source_dir="$(cd "$(dirname "$0")" && pwd)"
home="${EPIGRAPH_HOME:-/opt/epigraph}"
files=(compose.yml searxng units activate.sh backup.sh db-manifest.sh restore.sh watchdog.sh)
cd "$home"

docker image inspect "epigraph:$new" >/dev/null
for name in access.env workers-ai.env tunnel.env searxng.env; do
  [ -f "$name" ] || { echo "missing $home/$name: run setup-server.sh first" >&2; exit 1; }
done
if [ -z "${ALLOW_UNCONFIGURED:-}" ]; then
  grep -qx 'AUTH_MODE=access' access.env || { echo "access.env must contain AUTH_MODE=access" >&2; exit 1; }
  grep -Eq "^PUBLIC_URL=[\"']?https://[^/]" access.env ||
    { echo "access.env must contain PUBLIC_URL=https://<hostname of the app>" >&2; exit 1; }
  grep -q '^TUNNEL_TOKEN=.' tunnel.env || { echo "tunnel.env has no TUNNEL_TOKEN" >&2; exit 1; }
fi
touch .env
prev="$(sed -n 's/^TAG=//p' .env)"

if [ -n "$prev" ]; then
  if systemctl cat epigraph-backup.service >/dev/null 2>&1; then
    # Several deployments in a row would otherwise reach the start limit of the unit.
    sudo systemctl reset-failed epigraph-backup.service 2>/dev/null || true
    sudo systemctl start epigraph-backup.service || { echo "backup failed, nothing was changed" >&2; exit 1; }
    # Servers that were set up before Codex could draw have no folder for its login, and Compose needs one.
    sudo install -d -o 10001 -g 10001 -m 700 /srv/epigraph/codex
  else
    echo "WARNING: backup is not installed, deploying without one" >&2
  fi
fi

install_files() { # from
  local name
  for name in "${files[@]}"; do
    [ -e "$1/$name" ] || continue
    # Folders are filled in place: a running container keeps the folder it mounted.
    if [ -d "$1/$name" ]; then
      mkdir -p "$home/$name"
      cp -R "$1/$name/." "$home/$name/"
    else
      cp "$1/$name" "$home/$name"
    fi
  done
  chmod 755 ./*.sh searxng units
  chmod 644 compose.yml searxng/* units/*
}
start() {
  if grep -q '^TAG=' .env; then sed -i "s/^TAG=.*/TAG=$1/" .env; else echo "TAG=$1" >>.env; fi
  docker compose up -d --remove-orphans
  # SearXNG reads its settings only when it starts.
  if [ -n "$settings_changed" ]; then docker compose restart searxng; fi
}
healthy() {
  local body
  for _ in $(seq 1 "${HEALTH_TRIES:-45}"); do
    body="$(docker compose exec -T app curl -fsS -m 4 http://127.0.0.1:8080/healthz 2>/dev/null || true)"
    if [[ "$body" == *"\"$1\""* ]]; then return 0; fi
    sleep 2
  done
  return 1
}

settings_changed=""
if [ -f searxng/settings.yml ] && [ -f "$source_dir/searxng/settings.yml" ] &&
  ! cmp -s searxng/settings.yml "$source_dir/searxng/settings.yml"; then
  settings_changed=yes
fi

# A manual rollback runs the installed copy, which has no new files to put in place.
if [ "$source_dir" != "$(pwd)" ]; then
  rm -rf "${home:?}/previous"
  mkdir previous
  for name in "${files[@]}"; do
    if [ -e "$name" ]; then cp -R "$name" previous/; fi
  done
  install_files "$source_dir"
fi

if start "$new" && healthy "$new"; then
  echo "deploy ok: $new (previous: ${prev:-none})"
  exit 0
fi
echo "deploy failed: $new" >&2
docker compose logs --tail 40 app >&2 || true
if [ -z "$prev" ] || [ "$prev" = "$new" ]; then echo "nothing to roll back to" >&2; exit 1; fi
if [ "$source_dir" != "$(pwd)" ]; then install_files "$home/previous"; fi
if start "$prev" && healthy "$prev"; then echo "rolled back to $prev" >&2; else echo "ROLLBACK ALSO UNHEALTHY" >&2; fi
exit 1
