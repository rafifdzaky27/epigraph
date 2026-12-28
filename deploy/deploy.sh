#!/usr/bin/env bash
# Runs on the laptop. Builds the image, copies it and the deployment files to the server over SSH,
# starts it there, checks health and goes back to the previous version when the check fails.
# Usage: deploy/deploy.sh <ssh-host>
# Names and paths of this side are meant to be filled in before a command goes to the server.
# shellcheck disable=SC2029
set -euo pipefail
host="${1:?usage: deploy/deploy.sh <ssh-host>}"
cd "$(dirname "$0")/.."

if [ -n "$(git status --porcelain)" ]; then
  echo "uncommitted changes: commit first, so that the version names what runs" >&2
  exit 1
fi
sha="$(git rev-parse --short=12 HEAD)"

docker build -f deploy/Dockerfile --build-arg "GIT_SHA=$sha" -t "epigraph:$sha" .
echo "copying epigraph:$sha to $host"
# Most of an image is the same as in the version that runs. The server writes that one to a file, and rsync sends
# only what differs, which takes a minute instead of an hour on a slow line. Without it, everything is sent.
image="$(mktemp -d -p "$HOME")"
trap 'rm -rf "$image"' EXIT
docker save "epigraph:$sha" -o "$image/image.tar"
remote=/var/tmp/epigraph-image.tar
ssh "$host" "rm -f $remote; old=\$(docker inspect -f '{{.Config.Image}}' epigraph-app-1 2>/dev/null) && docker save \"\$old\" -o $remote || true"
if rsync --version >/dev/null 2>&1 && ssh "$host" 'command -v rsync >/dev/null'; then
  rsync --compress --partial --chmod=F600 --stats -e ssh "$image/image.tar" "$host:$remote" | grep -E 'Total (file size|bytes sent)'
  ssh "$host" "docker load -i $remote; rm -f $remote"
else
  gzip -1 <"$image/image.tar" | ssh "$host" "rm -f $remote; gunzip | docker load"
fi
tar -C deploy -cf - compose.yml searxng units activate.sh backup.sh db-manifest.sh restore.sh watchdog.sh |
  ssh "$host" 'rm -rf /opt/epigraph/next && mkdir /opt/epigraph/next && tar -C /opt/epigraph/next -xf -'
# -t lets sudo ask for its password for the backup that runs before the update.
ssh -t "$host" "/opt/epigraph/next/activate.sh $sha"
