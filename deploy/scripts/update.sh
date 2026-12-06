#!/usr/bin/env bash
# Updates SampForce to the latest code: backup, pull, rebuild one image at a time, set up the database, restart.
#
#   scripts/update.sh            # pulls the current branch with git
#   scripts/update.sh --no-pull  # rebuild what is already on disk (for example after copying a new release zip)
#
# Database set-up (collections, indexes) runs before the new API starts; if it fails, the old containers keep serving.
# The rebuild itself is scripts/rebuild.sh (swap on small servers, builds one at a time, health wait, smoke test).
set -euo pipefail
source "$(dirname "$0")/lib.sh"

use_running_compose
if [ "$COMPOSE_DESC" = "$DEPLOY_DIR/docker-compose.prod.yml" ]; then
  "$DEPLOY_DIR/scripts/backup.sh"
else
  echo "SampForce runs from $COMPOSE_DESC, not this folder's compose file: skipping scripts/backup.sh." >&2
  echo "Take a database backup your usual way before updating." >&2
fi
if [ "${1:-}" != "--no-pull" ]; then git -C "$DEPLOY_DIR/.." pull --ff-only; fi
# The pull may have changed the scripts: run the new rebuild.sh, which builds, restarts and checks.
exec "$DEPLOY_DIR/scripts/rebuild.sh" --no-pull
