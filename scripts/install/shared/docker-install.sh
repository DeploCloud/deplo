docker_version() { docker --version 2>/dev/null | awk '{print $3}' | tr -d , || true; }

# Docker from get.docker.com, on a host that has none.
ensure_docker() {
  if command -v docker >/dev/null 2>&1; then
    ok "Docker already installed ($(docker_version))"
    return 0
  fi
  spin_start "Installing Docker"
  if curl -fsSL https://get.docker.com </dev/null 2>&9 | sh >&9 2>&9; then
    systemctl enable --now docker >&9 2>&9 || true
    spin_ok "Docker installed ($(docker_version))"
  else
    spin_err "Docker installation failed"
    note "Transcript: $UI_LOG"
    exit 1
  fi
}
