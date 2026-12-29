# ==============================================================================
# 3. Traefik (always up; routes deployed apps, and the panel in domain mode)
# ==============================================================================
phase "Reverse proxy"

# @include scripts/install/shared/traefik.sh

# One renderer, called again by the takeover when the real ports come free. Blank
# lines from an empty block are harmless YAML, but stripped so the file an operator
# opens on the host reads like one somebody wrote.
write_traefik_compose() {
  [ "${DEPLO_HOSTING:-0}" = 1 ] && hosting_traefik_blocks "$(dirname "$TRAEFIK_COMPOSE")"
  traefik_compose /opt/deplo/acme | sed '/^$/d' > "$TRAEFIK_COMPOSE"
}

# Compose never looks inside an inline config, so a panel moved to a new host kept the old one.
traefik_configs() { [ -f "$TRAEFIK_COMPOSE" ] && sed -n '/^configs:$/,/^networks:$/p' "$TRAEFIK_COMPOSE"; return 0; }
traefik_up() { # $1 the configs before this run rendered the stack
  local changed=""
  [ -z "$1" ] || [ "$1" = "$(traefik_configs)" ] || changed=1
  docker compose -f "$TRAEFIK_COMPOSE" --env-file "$ENV_FILE" up -d ${changed:+--force-recreate} >&9 2>&9 </dev/null
  reconnect_proxy_networks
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

# The dashboard THROUGH the proxy on 443, which is the only proof that counts: the
# panel itself never went down.
panel_answers_on_443() {
  curl -fsk -o /dev/null --max-time 4 --resolve "$PANEL_HOST:443:127.0.0.1" \
    "https://$PANEL_HOST/api/health" </dev/null 2>/dev/null
}
wait_for_proxy() {
  local tries="$1" i=0
  while [ "$i" -lt "$tries" ]; do
    panel_answers_on_443 && return 0
    i=$((i + 1)); sleep 2
  done
  return 1
}

# Whether the dashboard answered on its address before this update touched the proxy: one that
# did and no longer does is rolled back.
PROXY_ANSWERED=false
note_proxy_answers() {
  [ "$MODE" = update ] || return 0
  local PANEL_HOST
  PANEL_HOST="$(live_panel_route)"
  if [ -n "$PANEL_HOST" ] && panel_answers_on_443; then PROXY_ANSWERED=true; fi
}

# A stack file as this update found it, for the rollback.
keep_before() { cp -p "$1" "$1.before" 2>/dev/null || rm -f "$1.before"; }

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
note_proxy_answers
keep_before "$TRAEFIK_COMPOSE"
TRAEFIK_CONFIGS="$(traefik_configs)"
write_traefik_compose
TRAEFIK_NOTE="$HTTP_PORT/$HTTPS_PORT, Let's Encrypt for $PANEL_HOST"
! own_certificate_host "$PANEL_HOST" || TRAEFIK_NOTE="$HTTP_PORT/$HTTPS_PORT, its own certificate for $PANEL_HOST"
spin_start "Starting Traefik and its socket proxy"
traefik_up "$TRAEFIK_CONFIGS"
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
