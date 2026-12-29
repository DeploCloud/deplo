# ==============================================================================
# 1. Docker
# ==============================================================================
# @include scripts/install/shared/hosting.sh

# The profile is written at the first boot only, so a Deplo in use never becomes a hosting one.
# A re-run of a hosting install is its update, and stays one.
resolve_hosting() {
  [ -f "$ENV_FILE" ] || return 0
  # Updates re-run this with no flags, so the choice is read back.
  if grep -q '^DEPLO_NO_USERNS_REMAP=1$' "$ENV_FILE"; then NO_USERNS_REMAP=1; fi
  if grep -q '^DEPLO_PROFILE=hosting$' "$ENV_FILE"; then DEPLO_HOSTING=1; return 0; fi
  [ "${DEPLO_HOSTING:-0}" = 1 ] || return 0
  err "This server already runs Deplo: --hosting only sets up a new install."
  note "Re-run without --hosting to update it, or install the hosting Deplo on a clean server."
  # Nothing was updated, so the Updates tab has no refusal to show.
  REFUSED_LEFT=1
  exit 1
}
resolve_hosting

# A fresh hosting install only: on an update the containers are Deplo's own.
refuse_used_docker() {
  { [ "${DEPLO_HOSTING:-0}" = 1 ] && [ ! -f "$ENV_FILE" ]; } || return 0
  local found
  found="$(docker ps -aq | wc -l | tr -d ' ')"
  [ "$found" != 0 ] || return 0
  err "Docker on this server already has $found container(s): --hosting needs a clean server."
  note "Docker's settings were not changed. Install the hosting Deplo on a server without containers."
  exit 1
}

phase "Docker"

# @include scripts/install/shared/docker-install.sh

ensure_docker

if ! docker compose version >/dev/null 2>&1; then
  err "Docker Compose v2 (\`docker compose\`) is required but was not found."
  note "Update Docker (it bundles the compose plugin) and re-run."
  exit 1
fi

refuse_used_docker

# @include scripts/install/shared/buildx.sh

ensure_buildx

# @include scripts/install/shared/git.sh

ensure_git

# @include scripts/install/shared/docker-pools.sh

configure_docker_address_pools
configure_docker_ipv6
ensure_clat

if [ "${DEPLO_HOSTING:-0}" = 1 ]; then
  apply_hosting_docker stop
  # The panel reads its own data folder on the host, owned by the host's root.
  PANEL_USERNS='    userns_mode: "host"'
fi
