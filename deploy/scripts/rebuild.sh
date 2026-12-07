#!/usr/bin/env bash
# Gets the latest code and rebuilds and restarts SampForce safely, on any server, also a small one.
#
#   scripts/rebuild.sh             # git pull, then rebuild and restart
#   scripts/rebuild.sh --no-pull   # rebuild what is on disk (for example after unpacking a new sampforce-selfhost.zip)
#
# What it does, in order:
#   1. git pull (unless --no-pull), and stops if the code on disk is still older than the build fixes
#   2. adds swap if memory + swap is below about 6 GB (building needs 2 to 3 GB per image; SAMPFORCE_NO_SWAP=1 skips)
#   3. finds the compose file SampForce runs from now (deploy/docker-compose.prod.yml, or the server's own file and
#      project name); SAMPFORCE_COMPOSE_FILE=/path/to/file.yml picks one by hand
#   4. builds the images one at a time, with a JavaScript heap sized to the server
#   5. restarts the containers (the database keeps its data), waits until they are healthy, and checks the site
# The running site keeps serving while the images build; it is only replaced in step 5.
set -euo pipefail
source "$(dirname "$0")/lib.sh"

if [ "${1:-}" != "--no-pull" ] && [ -d "$DEPLOY_DIR/../.git" ]; then
  echo "Getting the latest code..."
  git -C "$DEPLOY_DIR/.." pull --ff-only || {
    echo "git pull failed. If it says local changes would be overwritten, see what changed with" >&2
    echo "  git -C $(cd "$DEPLOY_DIR/.." && pwd) status" >&2
    echo "keep a copy of anything you need, then: git -C $(cd "$DEPLOY_DIR/.." && pwd) stash && scripts/rebuild.sh" >&2
    exit 1
  }
  # lib.sh may have changed with the pull: run the new copy of this script.
  exec "$DEPLOY_DIR/scripts/rebuild.sh" --no-pull
fi
require_current_code
command -v docker >/dev/null || { echo "Docker is needed first: SERVER_SETUP.md step 3." >&2; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "The Docker Compose plugin is needed: SERVER_SETUP.md step 3." >&2; exit 1; }

ensure_swap
use_running_compose
echo "Compose file: $COMPOSE_DESC"
build_images

echo "Restarting SampForce with the new images..."
compose up -d
recreate_stale
reload_nginx_gateways
# A service switched off since the last start (Caddy, with COMPOSE_EXTRA_FILE=docker-compose.behind-nginx.yml) would
# keep running and keep ports 80 and 443 from your own nginx: stop it.
active=" $(compose config --services | tr '\n' ' ') "
project="$(compose config 2>/dev/null | sed -n 's/^name: //p' | head -n1)"
for id in $(docker ps -q --filter "label=com.docker.compose.project=${project:-none}"); do
  svc="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.service"}}' "$id")"
  case "$active" in *" $svc "*) ;; *) echo "Stopping $svc (no longer part of this setup)"; docker rm -f "$id" >/dev/null ;; esac
done
echo "Waiting for every container to be healthy (up to 7 minutes)..."
if ! wait_healthy 420; then
  compose ps
  echo "See why with: docker logs --tail=100 <container name above>" >&2
  exit 1
fi
compose ps
if [ "$COMPOSE_DESC" = "$DEPLOY_DIR/docker-compose.prod.yml" ] && [ -e "$DEPLOY_DIR/.env" ]; then
  "$DEPLOY_DIR/scripts/smoke-test.sh" ${SMOKE_TEST_ARGS:-}
fi
docker image prune -f >/dev/null || true
echo "SampForce is rebuilt and running."
