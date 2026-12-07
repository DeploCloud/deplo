# ==============================================================================
# 1. Docker
# ==============================================================================
phase "Docker"

if ! command -v docker >/dev/null 2>&1; then
  spin_start "Installing Docker"
  if curl -fsSL https://get.docker.com </dev/null 2>&9 | sh >&9 2>&9; then
    systemctl enable --now docker >&9 2>&9 || true
    spin_ok "Docker installed ($(docker --version 2>/dev/null | awk '{print $3}' | tr -d , || true))"
  else
    spin_err "Docker installation failed"
    note "Transcript: $UI_LOG"
    exit 1
  fi
else
  ok "Docker already installed ($(docker --version 2>/dev/null | awk '{print $3}' | tr -d , || true))"
fi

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
