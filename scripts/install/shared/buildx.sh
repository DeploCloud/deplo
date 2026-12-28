# Every build runs through buildx, and a distribution's own Docker packages leave it out.
ensure_buildx() {
  docker buildx version >/dev/null 2>&1 && { ok "Docker Buildx $(docker buildx version 2>/dev/null | awk '{print $2}')"; return; }
  spin_start "Installing Docker Buildx"
  # Docker's own repository and the distribution's name the package differently.
  local pkg
  if command -v apt-get >/dev/null 2>&1; then apt-get update -qq >&9 2>&9 </dev/null || true; fi
  for pkg in docker-buildx-plugin docker-buildx docker-cli-buildx; do
    if command -v apt-get >/dev/null 2>&1; then
      DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$pkg" || true
    elif command -v dnf >/dev/null 2>&1; then dnf install -y -q "$pkg" || true
    elif command -v yum >/dev/null 2>&1; then yum install -y -q "$pkg" || true
    elif command -v zypper >/dev/null 2>&1; then zypper --non-interactive install -y "$pkg" || true
    elif command -v pacman >/dev/null 2>&1; then pacman -Sy --noconfirm "$pkg" || true
    elif command -v apk >/dev/null 2>&1; then apk add --no-cache "$pkg" || true
    fi >&9 2>&9 </dev/null
    if docker buildx version >/dev/null 2>&1; then spin_ok "Docker Buildx installed"; return; fi
  done
  spin_warn "Could not install Docker Buildx"
  note "Apps built from a repository or a Dockerfile will not build until it is there."
}
