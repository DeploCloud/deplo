# --- the platform already on this machine --------------------------------------
# Deplo cannot share ports 80 and 443 with another panel, so on a machine that has
# one the install is a TAKEOVER or it is nothing. Only these two are migratable;
# anything else holding the ports is still a hard stop.
# A RUNNING control-plane container is the evidence, never a directory: a box that
# once had Dokploy keeps /etc/dokploy forever, and one measured here was reported
# as a Dokploy machine while Coolify was the thing actually holding the ports.
# Dokploy runs its panel as a swarm task (`dokploy.1.<id>`), hence the anchors.
detect_foreign_platform() {
  local names
  names="$(docker ps --format '{{.Names}}' 2>/dev/null || true)"
  if printf '%s\n' "$names" | grep -qE '^dokploy(-traefik$|-postgres\.|\.)'; then
    printf 'dokploy'; return 0
  fi
  if printf '%s\n' "$names" | grep -qE '^coolify(-proxy|-db|-realtime)?$'; then
    printf 'coolify'; return 0
  fi
  printf ''
}

platform_label() {
  case "$1" in dokploy) printf 'Dokploy' ;; coolify) printf 'Coolify' ;; *) printf '%s' "$1" ;; esac
}

# Its Traefik's certificate store, inherited at the cutover so the domains that
# already point here keep answering HTTPS without asking Let's Encrypt again.
platform_acme_file() {
  case "$1" in
    dokploy) printf '/etc/dokploy/traefik/dynamic/acme.json' ;;
    coolify) printf '/data/coolify/proxy/acme.json' ;;
    *) printf '' ;;
  esac
}

# The first of these that nothing is listening on. Empty when they are all taken.
first_free_port() {
  local p
  for p in "$@"; do
    port_in_use "$p" || { printf '%s' "$p"; return 0; }
  done
  printf ''
}

resolve_a() {
  local out=""
  if command -v getent >/dev/null 2>&1; then
    out="$(getent ahostsv4 "$1" 2>/dev/null | awk '{print $1}' | sort -u || true)"
  elif command -v dig >/dev/null 2>&1; then
    out="$(dig +short A "$1" 2>/dev/null | grep -E '^[0-9.]+$' || true)"
  elif command -v host >/dev/null 2>&1; then
    out="$(host -t A "$1" 2>/dev/null | awk '/has address/ {print $NF}' || true)"
  fi
  printf '%s' "$out"
}

# `ahostsv6` maps an IPv4-only name into ::ffff:, which is not an AAAA record.
resolve_aaaa() {
  local out=""
  if command -v getent >/dev/null 2>&1; then
    out="$(getent ahostsv6 "$1" 2>/dev/null | awk '$1 !~ /^::ffff:/ {print $1}' | sort -u || true)"
  elif command -v dig >/dev/null 2>&1; then
    out="$(dig +short AAAA "$1" 2>/dev/null | grep ':' || true)"
  elif command -v host >/dev/null 2>&1; then
    out="$(host -t AAAA "$1" 2>/dev/null | awk '/has IPv6 address/ {print $NF}' || true)"
  fi
  printf '%s' "$out"
}

# The records of the kind this install serves on.
resolve_target() { if [ "${IP_FAMILY:-ipv4}" = ipv6 ]; then resolve_aaaa "$1"; else resolve_a "$1"; fi; }
