# ==============================================================================
# 1. Docker
# ==============================================================================
# @include scripts/install/shared/origin.sh

# The profile is written at the first boot only, so a Deplo in use never gets Origin.
# A re-run of an install with Origin is its update, and stays one.
# `hosting` is what it was called up to Deplo 1.0.
resolve_origin() {
  [ -f "$ENV_FILE" ] || return 0
  # Updates re-run this with no flags, so the choice is read back.
  if grep -q '^DEPLO_NO_USERNS_REMAP=1$' "$ENV_FILE"; then NO_USERNS_REMAP=1; fi
  if grep -qE '^DEPLO_PROFILE=(origin|hosting)$' "$ENV_FILE"; then DEPLO_ORIGIN=1; return 0; fi
  [ "${DEPLO_ORIGIN:-0}" = 1 ] || return 0
  err "This server already runs Deplo: --origin only sets up a new install."
  note "Re-run without --origin to update it, or install Deplo with Origin on a clean server."
  # Nothing was updated, so the Updates tab has no refusal to show.
  REFUSED_LEFT=1
  exit 1
}
resolve_origin

# A fresh install with Origin only: on an update the containers are Deplo's own.
refuse_used_docker() {
  { [ "${DEPLO_ORIGIN:-0}" = 1 ] && [ ! -f "$ENV_FILE" ]; } || return 0
  local found
  found="$(docker ps -aq | wc -l | tr -d ' ')"
  [ "$found" != 0 ] || return 0
  err "Docker on this server already has $found container(s): --origin needs a clean server."
  note "Docker's settings were not changed. Install Deplo with Origin on a server without containers."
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

if [ "${DEPLO_ORIGIN:-0}" = 1 ]; then
  apply_origin_docker stop
  # The panel reads its own data folder on the host, owned by the host's root.
  PANEL_USERNS='    userns_mode: "host"'
fi
