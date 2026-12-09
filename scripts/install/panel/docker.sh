# ==============================================================================
# 1. Docker
# ==============================================================================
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
