# ==============================================================================
# 1. Docker
# ==============================================================================
# @include scripts/install/shared/hosting.sh

# The profile is written at the first boot only, so a Deplo in use never becomes a hosting one.
# A re-run of a hosting install is its update, and stays one.
resolve_hosting() {
  [ -f "$ENV_FILE" ] || return 0
  if grep -q '^DEPLO_PROFILE=hosting$' "$ENV_FILE"; then DEPLO_HOSTING=1; return 0; fi
  [ "${DEPLO_HOSTING:-0}" = 1 ] || return 0
  err "This server already runs Deplo: --hosting only sets up a new install."
  note "Re-run without --hosting to update it, or install the hosting Deplo on a clean server."
  # Nothing was updated, so the Updates tab has no refusal to show.
  REFUSED_LEFT=1
  exit 1
}
resolve_hosting

phase "Docker"

# @include scripts/install/shared/docker-install.sh

ensure_docker

if ! docker compose version >/dev/null 2>&1; then
  err "Docker Compose v2 (\`docker compose\`) is required but was not found."
  note "Update Docker (it bundles the compose plugin) and re-run."
  exit 1
fi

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
