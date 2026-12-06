# Shared by the deploy scripts: run from anywhere, always operate on deploy/.
DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$DEPLOY_DIR"
# Installs from before the rename to SampForce keep their settings: dealflow.env becomes sampforce.env.
if [ -e dealflow.env ] && [ ! -e sampforce.env ]; then
  mv dealflow.env sampforce.env && echo "Renamed deploy/dealflow.env to deploy/sampforce.env (SampForce rename)." >&2
fi
# The backup container runs as the calling user (see the backup service).
export BACKUP_UID="$(id -u)" BACKUP_GID="$(id -g)"
env_value() { # env_value KEY  -> value from deploy/.env (empty if unset, or if there is no .env)
  [ -f "$DEPLOY_DIR/.env" ] || return 0
  sed -n "s/^$1=//p" "$DEPLOY_DIR/.env" | tail -n1
}
# COMPOSE_EXTRA_FILE in .env adds a second compose file, e.g. docker-compose.behind-nginx.yml (SERVER_SETUP.md).
COMPOSE_ARGS=(-f "$DEPLOY_DIR/docker-compose.prod.yml")
_extra="$(env_value COMPOSE_EXTRA_FILE)"
if [ -n "$_extra" ]; then
  case "$_extra" in /*) ;; *) _extra="$DEPLOY_DIR/$_extra" ;; esac
  [ -f "$_extra" ] || { echo "COMPOSE_EXTRA_FILE in deploy/.env names $_extra, which does not exist." >&2; exit 1; }
  COMPOSE_ARGS+=(-f "$_extra")
fi
compose() { docker compose "${COMPOSE_ARGS[@]}" "$@"; }
# The super admin scripts run SampForce's command-line tools (node dist/cli/*.js) in the API.
# Preferred: exec into the api container that is already running from this folder. That works whatever compose
# file or project name started it, so it is on the right network. Otherwise: a one-off container from
# docker-compose.prod.yml, which needs the database container to be up first.
API_CONTAINER=""
find_api() { # sets API_CONTAINER, or checks the database is ready for a one-off container
  API_CONTAINER="$(docker ps -q --filter label=com.docker.compose.service=api \
    --filter "label=com.docker.compose.project.working_dir=$DEPLOY_DIR" | head -n1)"
  [ -n "$API_CONTAINER" ] || require_database
}
api_cli() { # api_cli <tool.js> [args...]  (env vars named in API_CLI_ENV are passed through)
  local tool="$1"; shift
  local envs=() name
  for name in ${API_CLI_ENV:-}; do envs+=(-e "$name"); done
  if [ -n "$API_CONTAINER" ]; then
    docker exec "${envs[@]}" "$API_CONTAINER" node "dist/cli/$tool" "$@" < /dev/null
  else
    compose run --rm -T --no-deps "${envs[@]}" api node "dist/cli/$tool" "$@" < /dev/null
  fi
}

# require_database: stop with clear steps unless the MongoDB container is up and healthy (waits while it starts).
# A one-off api container would otherwise fail with
# "Server selection timeout ... mongo ... Temporary failure in name resolution".
require_database() {
  local id state="missing" i
  for i in $(seq 1 30); do
    id="$(compose ps -q mongo 2>/dev/null || true)"
    state="$( [ -n "$id" ] && docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id" 2>/dev/null || echo missing)"
    [ "$state" = healthy ] && return 0
    [ "$state" = starting ] || break
    sleep 2
  done
  echo "SampForce is not running from $DEPLOY_DIR (no api container, database state '$state')." >&2
  echo "Start it first, from that folder:" >&2
  echo "  docker compose -f docker-compose.prod.yml up -d" >&2
  echo "  docker compose -f docker-compose.prod.yml ps        # api and mongo should say (healthy)" >&2
  echo "If you start SampForce with your own compose file, start it with that file, then run this script again." >&2
  echo "If mongo keeps restarting: docker compose -f docker-compose.prod.yml logs --tail=50 mongo" >&2
  exit 1
}

# ───── Building the images on this server (scripts/rebuild.sh, install.sh, update.sh) ─────
# Building the web app and the API needs about 2 to 3 GB of memory each. Compose builds every service at the same
# time, so on a small server the builds together ran out of memory ("JavaScript heap out of memory", "Killed",
# SIGABRT). These helpers build one image at a time, size the build's memory to the server, and add swap if the
# server is short of memory.

mem_total_mb() { awk '/^MemTotal:/{m=$2} /^SwapTotal:/{s=$2} END{print int((m+s)/1024)}' /proc/meminfo; }
ram_mb() { awk '/^MemTotal:/{print int($2/1024)}' /proc/meminfo; }
# What a build needs, memory plus swap, while the running SampForce keeps serving (MB).
BUILD_MEMORY_NEEDED_MB="${BUILD_MEMORY_NEEDED_MB:-6144}"

as_root() { if [ "$(id -u)" = 0 ]; then "$@"; else sudo "$@"; fi; }

# ensure_swap: if memory + swap is below what a build needs, add a swap file (/swapfile, kept after a reboot).
# SAMPFORCE_NO_SWAP=1 skips it. Swap is only used while the build needs it; the running app does not slow down.
ensure_swap() {
  local total need_gb avail_mb file=/swapfile
  total="$(mem_total_mb)"
  [ "$total" -ge "$BUILD_MEMORY_NEEDED_MB" ] && { echo "Memory: $(ram_mb) MB RAM + swap = $total MB, enough to build."; return 0; }
  if [ "${SAMPFORCE_NO_SWAP:-}" = 1 ]; then
    echo "Memory: only $total MB RAM + swap (a build needs about $BUILD_MEMORY_NEEDED_MB MB); SAMPFORCE_NO_SWAP=1, so no swap added." >&2
    return 0
  fi
  need_gb=$(( (BUILD_MEMORY_NEEDED_MB - total + 1023) / 1024 )); [ "$need_gb" -lt 2 ] && need_gb=2
  if swapon --show=NAME --noheadings 2>/dev/null | grep -qx "$file"; then file=/swapfile-sampforce; fi
  [ -e "$file" ] && file="/swapfile-sampforce-$(date +%s)"
  avail_mb="$(df -Pm / | awk 'NR==2{print $4}')"
  if [ "$avail_mb" -lt $(( need_gb * 1024 + 10240 )) ]; then
    echo "Memory: only $total MB RAM + swap, and not enough free disk ($avail_mb MB) to add ${need_gb} GB of swap and still build." >&2
    echo "Free some disk space (docker system prune) or give the server more memory, then run this again." >&2
    return 1
  fi
  if [ "$(id -u)" != 0 ] && ! command -v sudo >/dev/null; then
    echo "Memory: only $total MB RAM + swap. Run this script as root, or add swap yourself (SERVER_SETUP.md step 2)." >&2
    return 1
  fi
  echo "Memory: only $(ram_mb) MB RAM + swap = $total MB; a build needs about $BUILD_MEMORY_NEEDED_MB MB."
  echo "Adding ${need_gb} GB of swap at $file (kept after a reboot; SAMPFORCE_NO_SWAP=1 skips this)..."
  if ! { { as_root fallocate -l "${need_gb}G" "$file" 2>/dev/null \
           || as_root dd if=/dev/zero of="$file" bs=1M count=$(( need_gb * 1024 )) status=none; } \
         && as_root chmod 600 "$file" && as_root mkswap "$file" >/dev/null && as_root swapon "$file"; }; then
    as_root rm -f "$file" || true
    echo "Could not add swap here (some virtual servers do not allow it). Building anyway; if the build stops with" >&2
    echo "\"Killed\" or \"heap out of memory\", give the server more memory (8 GB is comfortable)." >&2
    return 0
  fi
  grep -q "^$file " /etc/fstab || echo "$file none swap sw 0 0" | as_root tee -a /etc/fstab >/dev/null
  echo "Memory: now $(mem_total_mb) MB RAM + swap."
}

# build_heap_mb: the JavaScript heap for one build step. 3 GB where the server has room, never below 2 GB (the API
# and the web app compile in under 2 GB without the type check, which runs in CI instead).
build_heap_mb() {
  local h=$(( $(mem_total_mb) - 2560 ))
  [ "$h" -gt 3072 ] && h=3072
  [ "$h" -lt 2048 ] && h=2048
  echo "$h"
}

# require_current_code: stop if the code on disk predates the build fixes, which is what ran out of memory.
require_current_code() {
  local root="$DEPLOY_DIR/.."
  if ! grep -q NEXT_SKIP_TYPECHECK "$root/apps/web/Dockerfile" 2>/dev/null \
     || ! grep -q build:image "$root/apps/api/Dockerfile" 2>/dev/null; then
    echo "The code in $(cd "$root" && pwd) is older than the build fixes (the web build ran out of memory at" >&2
    echo "\"Checking validity of types\"). Get the latest code first:  git -C $(cd "$root" && pwd) pull" >&2
    echo "(or unpack the latest sampforce-selfhost.zip over it), then run this again." >&2
    return 1
  fi
}

# build_images: builds every image the compose file builds, one at a time (API first, the web app last).
build_images() {
  local heap svc services=() web=()
  heap="$(build_heap_mb)"
  # Services with a build section, read from the merged configuration (two-space service names under services:).
  for svc in $(compose config 2>/dev/null | awk '/^[^ ]/{in_s=($1=="services:")} in_s && /^  [^ ]/{svc=$1; sub(/:$/,"",svc)} in_s && /^    build:/{print svc}'); do
    case "$svc" in web*) web+=("$svc") ;; *) services+=("$svc") ;; esac
  done
  for svc in "${services[@]}" "${web[@]}"; do
    echo "Building $svc (JavaScript heap ${heap} MB; one image at a time)..."
    COMPOSE_PARALLEL_LIMIT=1 compose build --build-arg "BUILD_NODE_HEAP_MB=$heap" "$svc"
  done
}

# use_running_compose: if SampForce already runs on this server from another compose file (a server set up with its
# own file and project name), point compose() at that file and project, so a rebuild updates the containers that are
# actually serving instead of starting a second copy. SAMPFORCE_COMPOSE_FILE=/path/file.yml picks a file by hand.
COMPOSE_DESC="$DEPLOY_DIR/docker-compose.prod.yml"
use_running_compose() {
  local id files project workdir f args=()
  if [ -n "${SAMPFORCE_COMPOSE_FILE:-}" ]; then
    [ -f "$SAMPFORCE_COMPOSE_FILE" ] || { echo "SAMPFORCE_COMPOSE_FILE=$SAMPFORCE_COMPOSE_FILE does not exist." >&2; return 1; }
    files="$(cd "$(dirname "$SAMPFORCE_COMPOSE_FILE")" && pwd)/$(basename "$SAMPFORCE_COMPOSE_FILE")"
  else
    for id in $(docker ps -aq --filter label=com.docker.compose.service=api); do
      files="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$id")"
      # Only a compose file that builds SampForce's API counts (another app on the server may have an "api" too).
      for f in ${files//,/ }; do [ -f "$f" ] && grep -q 'apps/api/Dockerfile' "$f" && break 2; done
      files=""
    done
  fi
  [ -n "$files" ] || return 0
  # Started by this folder's own compose file (with or without COMPOSE_EXTRA_FILE): nothing to change.
  case ",$files," in *",$DEPLOY_DIR/docker-compose.prod.yml,"*) return 0 ;; esac
  if [ -n "${id:-}" ]; then
    project="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$id")"
    workdir="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$id")"
  fi
  for f in ${files//,/ }; do args+=(-f "$f"); done
  [ -n "${project:-}" ] && args+=(-p "$project")
  [ -n "${workdir:-}" ] && [ -d "$workdir" ] && args+=(--project-directory "$workdir")
  COMPOSE_ARGS=("${args[@]}")
  COMPOSE_DESC="${files//,/ }${project:+ (project $project)}"
}

# wait_healthy [seconds]: waits until every running container of the project is healthy (or running, if it has no
# health check); prints the state of each and returns 1 if one is not.
wait_healthy() {
  local limit="${1:-450}" waited=0 id state bad name
  while :; do
    bad=""
    for id in $(compose ps -q); do
      state="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id")"
      case "$state" in healthy|running) ;; *) bad="$bad $(docker inspect -f '{{.Name}}' "$id" | tr -d /)=$state" ;; esac
    done
    [ -z "$bad" ] && return 0
    [ "$waited" -ge "$limit" ] && { echo "Not healthy after ${limit}s:$bad" >&2; return 1; }
    sleep 5; waited=$(( waited + 5 ))
  done
}

# recreate_stale: restarts every container still running an older copy of its image. `up -d` recreates the services
# that build an image, but not the worker, which only names the API's image: after a rebuild it kept running the old
# code until something else restarted it.
recreate_stale() {
  local project id svc tag stale=()
  project="$(compose config 2>/dev/null | sed -n 's/^name: //p' | head -n1)"
  for id in $(docker ps -q --filter "label=com.docker.compose.project=${project:-none}"); do
    tag="$(docker inspect -f '{{.Config.Image}}' "$id")"
    [ "$(docker image inspect -f '{{.Id}}' "$tag" 2>/dev/null)" = "$(docker inspect -f '{{.Image}}' "$id")" ] && continue
    svc="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.service"}}' "$id")"
    stale+=("$svc")
  done
  [ "${#stale[@]}" -eq 0 ] && return 0
  echo "Restarting with the new image: ${stale[*]}"
  compose up -d --no-deps --force-recreate "${stale[@]}"
}

# reload_nginx_gateways: an nginx container in front of SampForce (a gateway such as "samp-force") looks up the
# api and web containers' addresses once, when it starts. Recreated containers get new addresses, so nginx kept
# sending requests to the old ones and the site answered "502 Bad Gateway" until nginx was restarted. Reload every
# nginx container that shares a Docker network with SampForce's API or web app.
reload_nginx_gateways() {
  local project id net c image seen=" "
  project="$(compose config 2>/dev/null | sed -n 's/^name: //p' | head -n1)"
  for id in $(docker ps -q --filter "label=com.docker.compose.project=${project:-none}"); do
    for net in $(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$id"); do
      for c in $(docker network inspect -f '{{range $k, $v := .Containers}}{{$k}} {{end}}' "$net" 2>/dev/null); do
        case "$seen" in *" $c "*) continue ;; esac
        seen="$seen$c "
        image="$(docker inspect -f '{{.Config.Image}}' "$c" 2>/dev/null || true)"
        case "$image" in *nginx*) ;; *) continue ;; esac
        echo "Reloading the nginx gateway $(docker inspect -f '{{.Name}}' "$c" | tr -d /) so it finds the new containers"
        docker exec "$c" nginx -s reload >/dev/null 2>&1 || docker restart "$c" >/dev/null
      done
    done
  done
}
