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
    # traefik:v3.7 (NOT v3.3): Docker Engine 29 raised the min API to 1.40, which
    # Traefik <=3.3 can't negotiate, breaking the docker provider on every poll.
    # ACME is HTTP-01, same as the master - it issues certs for apps deployed here
    # whose domains resolve (DNS) to this host. The acme dir persists certs.
    cat > "$TRAEFIK_DIR/docker-compose.yml" <<YAML
services:
  traefik:
    image: traefik:v3.7.20
    container_name: deplo-traefik
    restart: unless-stopped
    logging:
      driver: local
      options:
        max-size: 20m
        max-file: "5"
    depends_on:
      - deplo-socket-proxy
    command:
      - --providers.docker=true
      - --providers.docker.endpoint=tcp://deplo-socket-proxy:2375
      - --providers.docker.exposedbydefault=false
      - --providers.docker.network=deplo
      - --entrypoints.web.address=:80
      - --entrypoints.web.http.redirections.entrypoint.to=websecure
      - --entrypoints.web.http.redirections.entrypoint.scheme=https
      # Pinned BELOW the routes on :80 - see the identical block in install.sh.
      # An entrypoint redirection outranks every router on its entrypoint, so
      # without this every domain on the \`none\` certificate provider (the default
      # for a new domain, served plain-HTTP on \`web\`) is redirected to an https
      # it has no certificate for. A host with no route of its own still redirects.
      - --entrypoints.web.http.redirections.entrypoint.priority=1
      - --entrypoints.websecure.address=:443
      # No ceiling on a request body - see the identical block in install.sh.
      - --entrypoints.web.transport.respondingtimeouts.readtimeout=0
      - --entrypoints.websecure.transport.respondingtimeouts.readtimeout=0
      - --certificatesresolvers.letsencrypt.acme.httpchallenge=true
      - --certificatesresolvers.letsencrypt.acme.httpchallenge.entrypoint=web
      - --certificatesresolvers.letsencrypt.acme.email=${ACME_EMAIL:-admin@acme.com}
      - --certificatesresolvers.letsencrypt.acme.storage=/acme/acme.json
      - --certificatesresolvers.letsencrypt.acme.keytype=EC256
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - $TRAEFIK_DIR/acme:/acme
    networks:
      - deplo
      - deplo-socket
  # Same shape as install.sh - Traefik reads container labels THROUGH this rather
  # than holding /var/run/docker.sock. A \`:ro\` mount does not help: read-only is
  # about the socket FILE, the API behind it stays complete, so code execution in
  # the internet-facing proxy would be root on the host. GET-only (POST=0), and
  # only the endpoints the docker provider reads.
  deplo-socket-proxy:
    image: tecnativa/docker-socket-proxy:v0.5.0
    restart: unless-stopped
    logging:
      driver: local
      options:
        max-size: 20m
        max-file: "5"
    environment:
      - CONTAINERS=1
      - NETWORKS=1
      - EVENTS=1
      - VERSION=1
      - POST=0
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
    networks:
      - deplo-socket
networks:
  deplo:
    external: true
  # Its own internal leg. Apps live on their Environment's network, but Traefik is
  # on ALL of them and resolves this proxy BY NAME, so an app that could answer to
  # that name would write the host's routing table - and one that could REACH the
  # proxy could enumerate every other team's containers, environment included.
  # Internal: no route off the host, and only Traefik on the other end.
  deplo-socket:
    internal: true
YAML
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
