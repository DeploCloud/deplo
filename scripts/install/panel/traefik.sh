# ==============================================================================
# 3. Traefik (always up; routes deployed apps, and the panel in domain mode)
# ==============================================================================
phase "Reverse proxy"

# traefik:v3.7 (NOT v3.3): Docker Engine 29 raised the min API to 1.40, which
# Traefik <=3.3 cannot negotiate, breaking the docker provider on every poll.
# container_name is what the agent identifies OUR proxy by - without it Deplo
# refuses to manage this stack and the panel's own settings go read-only.
# One renderer, called again by the takeover when the real ports come free.
write_traefik_compose() {
cat > "$TRAEFIK_COMPOSE" <<YAML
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
$TRAEFIK_FILE_PROVIDER
      - --entrypoints.web.address=:80
      - --entrypoints.web.http.redirections.entrypoint.to=websecure
      - --entrypoints.web.http.redirections.entrypoint.scheme=https
      # Pinned BELOW the routes on :80. A Traefik entrypoint redirection is a
      # router of its own at a priority nothing can outrank (measured: a route at
      # MaxInt32 still gets the 301), so without this every plain-HTTP route on
      # this host is answered with a redirect to an https it has no certificate
      # for - the panel when its HTTPS is off, and EVERY app domain on the \`none\`
      # certificate provider, which is the default a new domain is born with.
      # A host with no route of its own still redirects, which is the job.
      - --entrypoints.web.http.redirections.entrypoint.priority=1
      - --entrypoints.websecure.address=:443
      # No ceiling on a request body: Traefik's 60s read timeout cut off every
      # upload slower than that, whatever its size (a backup restore, an archive).
      - --entrypoints.web.transport.respondingtimeouts.readtimeout=0
      - --entrypoints.websecure.transport.respondingtimeouts.readtimeout=0
      - --certificatesresolvers.letsencrypt.acme.httpchallenge=true
      - --certificatesresolvers.letsencrypt.acme.httpchallenge.entrypoint=web
      # The RESOLVED address, not \${ACME_EMAIL}: the panel reads this file back to
      # show and edit the certificate contact, and a variable it cannot expand
      # was displayed literally.
      - --certificatesresolvers.letsencrypt.acme.email=$ACME_EMAIL
      - --certificatesresolvers.letsencrypt.acme.storage=/acme/acme.json
      - --certificatesresolvers.letsencrypt.acme.keytype=EC256
    ports:
      - "$PROXY_BIND$HTTP_PORT:80"
      - "$PROXY_BIND$HTTPS_PORT:443"
    volumes:
      - /opt/deplo/acme:/acme
$TRAEFIK_CERT_MOUNT
    networks:
      - deplo
      - deplo-socket
$TRAEFIK_CONFIG_MOUNT
  # Traefik reads the container labels it routes on THROUGH this, instead of
  # holding /var/run/docker.sock itself. A \`:ro\` mount would not have helped:
  # read-only is about the socket FILE, while the API behind it stays complete,
  # so any code execution inside the internet-facing proxy is root on the host.
  # This filter is the actual boundary - GET-only (POST=0), and only the four
  # endpoints the docker provider reads.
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
${TRAEFIK_TUNNEL_SERVICE:-}
${TRAEFIK_DNS_TUNNEL_SERVICES:-}
$TRAEFIK_PANEL_CONFIG
networks:
  deplo:
    external: true
  # Its own internal leg: a socket proxy an app could reach would let it enumerate
  # every other team's containers, environment included. Apps are on their own
  # Environment's network now, but Traefik sits on ALL of them and resolves this
  # proxy BY NAME, so whoever answers that name writes the routing table - which is
  # why the name stays reserved (RESERVED_SHARED_NETWORK_NAMES).
  deplo-socket:
    internal: true
YAML
# Blank lines from an empty block above are harmless YAML, but strip them so the
# file an operator opens on the host reads like one somebody wrote.
sed -i '/^$/d' "$TRAEFIK_COMPOSE"
}

# A recreated proxy is off every Environment's network, and only a deploy puts it
# back: until then every app on one answers nothing. The agent's rule, verbatim.
reconnect_proxy_networks() {
  local net
  for net in $(docker network ls --format '{{.Name}}' 2>/dev/null \
      | grep -E '^deplo-(env|team|preview)-' || true); do
    docker network connect "$net" deplo-traefik >&9 2>&9 || true
  done
}

# The interim ports were picked at preflight and are bound only now, minutes
# later: the other panel's proxy can have started in between and taken one.
# Measured: Coolify's proxy comes up on its first deploy and holds 8080.
takeover_repick_ports() {
  [ -n "$TAKEOVER" ] && [ "$TAKEOVER_PAST" = 0 ] || return 0
  local moved=0 p
  for p in HTTP_PORT HTTPS_PORT PANEL_PORT LINK_PORT; do
    if port_in_use "${!p}" && ! ours_holds_port "${!p}"; then
      case "$p" in
        HTTP_PORT) HTTP_PORT="$(first_free_port 8080 8081 8090)" ;;
        HTTPS_PORT) HTTPS_PORT="$(first_free_port 8443 8444 9443)" ;;
        PANEL_PORT) PANEL_PORT="$(first_free_port 3000 3001 3002 3003)" ;;
        # Before this machine's agent is installed below, so nothing has saved it yet.
        LINK_PORT) LINK_PORT="$(first_free_port 3101 3102 3103 3104)" ;;
      esac
      moved=1
    fi
  done
  [ "$moved" = 1 ] || return 0
  warn "A port picked at preflight was taken meanwhile - Deplo now waits on :$PANEL_PORT, proxy on $HTTP_PORT/$HTTPS_PORT."
  state_set takeover_panel_port "$PANEL_PORT"
  state_set takeover_http_port "$HTTP_PORT"
  state_set takeover_https_port "$HTTPS_PORT"
  state_set link_port "$LINK_PORT"
  DEPLO_EXPOSE="$(panel_ports)"
  render_traefik_panel_config
}
takeover_repick_ports
write_traefik_compose
TRAEFIK_NOTE="$HTTP_PORT/$HTTPS_PORT, Let's Encrypt for $PANEL_HOST"
spin_start "Starting Traefik and its socket proxy"
docker compose -f "$TRAEFIK_COMPOSE" --env-file "$ENV_FILE" up -d >&9 2>&9 </dev/null
reconnect_proxy_networks
spin_ok "Traefik running" "$TRAEFIK_NOTE"

# The server agent manages the proxy at $AGENT_DATA/traefik - that is the one
# path TraefikConfig reads and writes. Point it at the stack we just wrote so
# THIS host's proxy is manageable from the panel like every other host's, instead
# of the agent installing a second Traefik that cannot have :80/:443.
#
# A symlink rather than a move: uninstall.sh does `rm -rf $AGENT_DATA`,
# which takes the link and leaves the control plane's Traefik (and its acme.json,
# i.e. every certificate already issued) exactly where it is. Never overwrite a
# real directory there - that would be an agent that installed its own proxy
# first, and adopting it silently is not ours to do.
if [ ! -e /var/lib/deplo-agent/traefik ]; then
  mkdir -p /var/lib/deplo-agent
  chmod 700 /var/lib/deplo-agent
  ln -s "$DEPLO_DIR/traefik" /var/lib/deplo-agent/traefik
fi
