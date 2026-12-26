docker_version() { docker --version 2>/dev/null | awk '{print $3}' | tr -d , || true; }

# The script get.docker.com serves, at one reviewed commit of docker/docker-install: move both lines together.
DOCKER_INSTALL_SHA256="77f623a9f23857ebc45a50e37696fc406e3a60bda4ef17399444f792ecf8895d"
fetch_docker_install() {
  curl -fsSL --retry 3 -o "$1" https://raw.githubusercontent.com/docker/docker-install/6937af6a110f3e5935f3116242eb079505cd56f0/install.sh &&
    echo "$DOCKER_INSTALL_SHA256  $1" | sha256sum -c -
}

# Docker, on a host that has none.
ensure_docker() {
  if command -v docker >/dev/null 2>&1; then
    ok "Docker already installed ($(docker_version))"
    return 0
  fi
  spin_start "Installing Docker"
  local script; script="$(mktemp)"
  if fetch_docker_install "$script" </dev/null >&9 2>&9 && sh "$script" </dev/null >&9 2>&9; then
    rm -f "$script"
    systemctl enable --now docker >&9 2>&9 || true
    spin_ok "Docker installed ($(docker_version))"
  else
    rm -f "$script"
    spin_err "Docker installation failed"
    note "Transcript: $UI_LOG"
    exit 1
  fi
}
