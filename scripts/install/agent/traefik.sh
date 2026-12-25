# ==============================================================================
# 3b. Traefik reverse proxy (idempotent)
# ==============================================================================
# Deplo's deploys emit `traefik.*` labels and join their Environment's network, but
# something must READ those labels and route traffic - that is Traefik, which the
# agent connects to each of those networks as it creates them. The master
# host runs it; a remote needs its own. Install it here, but never fight for the
# box: skip if a Traefik is already running (idempotent re-runs, or the operator's
# own proxy), and only claim :80/:443 if they are free, otherwise warn and let
# the operator wire their existing proxy to the `deplo` network.
phase "Reverse proxy"

# @include scripts/install/shared/traefik.sh

TRAEFIK_DIR="$AGENT_DATA/traefik"
if [ "$STORAGE_ONLY" = "1" ]; then
  skip "Storage-only server: skipping Traefik (nothing is routed here)"
elif [ "$BUILD_ONLY" = "1" ]; then
  skip "Build-only server: skipping Traefik (it builds images, it routes nothing)"
elif [ "$IMPORT_ONLY" = "1" ]; then
  skip "Migration source: skipping Traefik (this host has its own, and it is not ours)"
elif [[ "$(docker ps --filter status=running --format '{{.Image}} {{.Names}}' 2>/dev/null || true)" == *[Tt]raefik* ]]; then
  ok "Traefik already running, leaving it untouched"
else
  # Is anything already bound to 80 or 443? (ss if present, else netstat, else
  # a best-effort docker port check.) If so, don't try to bind them.
  PORTS_FREE=true
  LISTENING=""
  if command -v ss >/dev/null 2>&1; then
    LISTENING="$(ss -ltn 2>/dev/null || true)"
  elif command -v netstat >/dev/null 2>&1; then
    LISTENING="$(netstat -ltn 2>/dev/null || true)"
  fi
  [[ $LISTENING =~ [.:](80|443)([[:space:]]|$) ]] && PORTS_FREE=false
  if [ "$PORTS_FREE" != true ]; then
    warn "Ports 80/443 are already in use on this host, NOT installing Traefik."
    note "Apps deployed here are not routed until a reverse proxy on the shared 'deplo'"
    note "network handles their traefik.* labels. Point your existing proxy at that"
    note "network, or free 80/443 and re-run."
  else
    mkdir -p "$TRAEFIK_DIR/acme"
    touch "$TRAEFIK_DIR/acme/acme.json"
    chmod 600 "$TRAEFIK_DIR/acme/acme.json"
    [ "${HOSTING:-0}" = 1 ] && hosting_traefik_blocks "$TRAEFIK_DIR"
    # ACME is HTTP-01, same as the panel's host: it issues certificates for apps deployed
    # here whose domains resolve to this host. The acme dir persists them.
    traefik_compose "$TRAEFIK_DIR/acme" | sed '/^$/d' > "$TRAEFIK_DIR/docker-compose.yml"
    spin_start "Installing Traefik reverse proxy"
    if docker compose -f "$TRAEFIK_DIR/docker-compose.yml" up -d >&9 2>&9 </dev/null \
       || docker-compose -f "$TRAEFIK_DIR/docker-compose.yml" up -d >&9 2>&9 </dev/null; then
      spin_ok "Traefik running" "deplo-traefik, ports 80/443"
    else
      spin_warn "Traefik failed to start"
      note "Apps deployed here will not be routed until it is. Inspect:"
      note "docker compose -f $TRAEFIK_DIR/docker-compose.yml logs"
    fi
  fi
fi
