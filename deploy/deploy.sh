#!/usr/bin/env bash
# Runs on the laptop. Builds the image, copies it and the deployment files to the server over SSH,
# starts it there, checks health and goes back to the previous version when the check fails.
# Usage: deploy/deploy.sh <ssh-host>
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
docker save "epigraph:$sha" | gzip -1 | ssh "$host" 'gunzip | docker load'
tar -C deploy -cf - compose.yml searxng units activate.sh backup.sh db-manifest.sh restore.sh watchdog.sh |
  ssh "$host" 'rm -rf /opt/epigraph/next && mkdir /opt/epigraph/next && tar -C /opt/epigraph/next -xf -'
# -t lets sudo ask for its password for the backup that runs before the update.
ssh -t "$host" "/opt/epigraph/next/activate.sh $sha"
