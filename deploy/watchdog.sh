#!/usr/bin/env bash
# Docker restarts containers that exit, not containers that hang. This covers the second case.
set -euo pipefail
docker ps -q --filter health=unhealthy \
  --filter "label=com.docker.compose.project=${PROJECT:-epigraph}" \
  --filter label=com.docker.compose.service=app | xargs -r docker restart
