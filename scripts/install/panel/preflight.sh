# ==============================================================================
# 0. Preflight
# ==============================================================================
# Everything that can be known BEFORE the machine is touched is checked here, so
# a host that cannot finish says so in ten seconds instead of after installing
# Docker. Failures stop the run (--force overrides); warnings never do.
phase "Preflight"
update_step check

PF_FAIL=0
PF_WARN=0
pf_fail() { PF_FAIL=$((PF_FAIL + 1)); err "$1"; [ -n "${2:-}" ] && note "$2"; return 0; }
pf_warn() { PF_WARN=$((PF_WARN + 1)); warn "$1"; [ -n "${2:-}" ] && note "$2"; return 0; }

# System -----------------------------------------------------------------------
OS_NAME="$( . /etc/os-release 2>/dev/null && printf '%s %s' "${NAME:-Linux}" "${VERSION_ID:-}" || true )"
ARCH="$(uname -m)"
case "$ARCH" in
  x86_64|amd64|aarch64|arm64) ok "${OS_NAME:-Linux} on $ARCH" ;;
  *) pf_fail "Unsupported architecture '$ARCH'." "Deplo ships linux/amd64 and linux/arm64 images only." ;;
esac

if [ "${BASH_VERSINFO:-0}" -lt 4 ]; then
  pf_fail "Bash 4 or newer is required (found ${BASH_VERSION:-unknown})."
fi

if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
  ok "systemd present"
else
  pf_warn "No systemd on this host." "The control plane still runs, but this machine cannot become a Deplo server."
fi

MISSING=""
for bin in curl openssl; do
  command -v "$bin" >/dev/null 2>&1 || MISSING="$MISSING $bin"
done
if [ -n "$MISSING" ]; then
  pf_fail "Missing required tool(s):$MISSING." "Install them with this system's package manager and re-run."
else
  ok "curl and openssl present"
fi

# Resources --------------------------------------------------------------------
# Minimum 2 cores and 4 GB, recommended 4 and 8, 30 GB either way - and it is
# about the APPS: Deplo itself fits in far less.
MEM_MB="$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo 2>/dev/null || echo 0)"
if [ "${MEM_MB:-0}" -ge 3800 ]; then ok "Memory: ${MEM_MB} MB"
elif [ "${MEM_MB:-0}" -ge 1800 ]; then pf_warn "Only ${MEM_MB} MB of RAM." "Deplo runs, but 2 GB leaves almost nothing for the apps you deploy. 4 GB is the minimum."
else pf_warn "Only ${MEM_MB} MB of RAM detected." "Deplo and Postgres fit, but there is nothing left for a build or an app. 4 GB is the minimum."; fi

CPU_CORES="$(nproc 2>/dev/null || echo 0)"
if [ "${CPU_CORES:-0}" -ge 2 ]; then ok "CPU: ${CPU_CORES} cores"
elif [ "${CPU_CORES:-0}" -ge 1 ]; then pf_warn "Only ${CPU_CORES} CPU $(plural "$CPU_CORES" core)." "A build takes the whole machine. 2 cores is the minimum, 4 the recommendation."
else skip "CPU: cannot tell how many cores this host has"; fi

# An update only adds the new version's image, and a takeover's worker already has it.
DISK_NEED=8
[ "$FIRST_INSTALL" = true ] || DISK_NEED=4
[ "$TAKEOVER_WORKER" != true ] || DISK_NEED=0
DISK_GB="$(df -PBG / 2>/dev/null | awk 'NR==2 {gsub("G","",$4); print $4}' || true)"
if [ "${DISK_GB:-0}" -ge 30 ]; then ok "Disk: ${DISK_GB} GB free on /"
elif [ "${DISK_GB:-0}" -ge "$DISK_NEED" ]; then pf_warn "${DISK_GB} GB free on /." "Images and build caches grow fast; 30 GB is the recommended minimum."
else pf_fail "Only ${DISK_GB:-0} GB free on /." "Deplo's own images need $DISK_NEED GB. Free some space and re-run."; fi

# Docker -----------------------------------------------------------------------
if command -v docker >/dev/null 2>&1; then
  DOCKER_V="$(docker --version 2>/dev/null | awk '{print $3}' | tr -d , || true)"
  if docker info >/dev/null 2>&1; then ok "Docker $DOCKER_V, daemon responding"
  else pf_fail "Docker $DOCKER_V is installed but its daemon is not answering." "Start it: systemctl start docker"; fi
  if docker compose version >/dev/null 2>&1; then
    ok "Docker Compose $(docker compose version --short 2>/dev/null)"
  else
    pf_fail "Docker Compose v2 (\`docker compose\`) is missing." "Update Docker - it bundles the compose plugin."
  fi
else
  step "Docker is not installed - the installer will add it"
fi

# Ports ------------------------------------------------------------------------
# 80/443 belong to Traefik, and 3000 to the panel on loopback - a bind that still
# collides with anything else holding that port. Somebody else's nginx on :80 is
# the single most common way an install ends up half-working.
ours_holds_port() {
  # Docker prints consecutive ports as one range: 127.0.0.1:3000-3001->3000-3001/tcp.
  docker ps --format '{{.Names}} {{.Ports}}' 2>/dev/null \
    | grep -E '^(deplo-traefik|deplo-deplo-1) ' | grep -oE ':[0-9]+(-[0-9]+)?->' \
    | awk -F'[:>-]' -v p="$1" '{ lo = $2 + 0; hi = ($3 == "" ? lo : $3 + 0) } lo <= p && p <= hi { f = 1 } END { exit !f }'
}

# A takeover already in flight keeps the ports it chose; a fresh one asks first.
# Past the cutover the ports are already Deplo's and nothing below moves them -
# a re-run there only finishes the removal.
TAKEOVER=""
TAKEOVER_PAST=0
TAKEOVER_STATE="$(state_get takeover || true)"
case "$TAKEOVER_STATE" in
  pending | ready | failed) TAKEOVER="$(state_get takeover_platform || true)" ;;
  done | removing)
    TAKEOVER="$(state_get takeover_platform || true)"
    TAKEOVER_PAST=1
    ;;
esac
if [ "$TAKEOVER_WORKER" = true ] && [ -z "$TAKEOVER" ]; then
  ok "No takeover in progress on this machine."
  takeover_unit_remove
  exit 0
fi

if [ -z "$TAKEOVER" ] && [ "$MODE" = install ]; then
  FOREIGN="$(detect_foreign_platform)"
  if [ -n "$FOREIGN" ]; then
    FOREIGN_LABEL="$(platform_label "$FOREIGN")"
    blank
    warn "$FOREIGN_LABEL is already running on this machine."
    note "Deplo can only install here by taking its place: it brings your projects"
    note "across, then removes $FOREIGN_LABEL. Two panels cannot share 80 and 443."
    note "Nothing is touched until you have looked at what came over."
    # A snapshot is the ONLY way back once the cutover has worked: the removal
    # runs straight after it, so nothing of theirs is left to start again.
    note "Take a snapshot of this server first. It is one click at every provider,"
    note "and it covers what the takeover itself cannot put back."
    if [ "$CHECK_ONLY" = true ]; then
      # Report on the install that WOULD happen, temporary ports and all -
      # nothing here changes anything, and a check that measured the wrong ports
      # would fail the machine over a conflict the real install never has.
      TAKEOVER="$FOREIGN"
      pf_warn "This install would be a takeover of $FOREIGN_LABEL." \
        "Deplo would wait on a free port until you finished the migration."
    elif [ "${DEPLO_TAKEOVER:-}" = "$FOREIGN" ]; then
      TAKEOVER="$FOREIGN"
      ok "Taking over from $FOREIGN_LABEL (DEPLO_TAKEOVER=$FOREIGN)"
    else
      # --yes deliberately does NOT answer this one: removing somebody else's
      # platform is not a default to take on their behalf.
      ANSWER="$(ask "Migrate off $FOREIGN_LABEL and let Deplo replace it? [y/N]" || true)"
      case "$ANSWER" in
        y | Y | yes | YES | s | S | si | SI)
          TAKEOVER="$FOREIGN"
          ;;
        *)
          blank
          err "Nothing was installed - $FOREIGN_LABEL is still yours."
          note "To take it over later, re-run this and answer yes, or set"
          note "  DEPLO_TAKEOVER=$FOREIGN"
          exit 1
          ;;
      esac
    fi
  fi
fi

# Where the panel and the proxy answer. Everything downstream reads these, so the
# cutover is this script run again with the real ones.
PANEL_PORT=3000
HTTP_PORT=80
HTTPS_PORT=443
PROXY_BIND=""

# A port this install already chose, when it is still free or already ours - so a
# re-run does not walk the panel down the list every time it is called.
kept_port() {
  local kept; kept="$(state_get "$1" || true)"
  [ -n "$kept" ] || return 1
  ours_holds_port "$kept" && { printf '%s' "$kept"; return 0; }
  port_in_use "$kept" && return 1
  printf '%s' "$kept"
}

if [ -n "$TAKEOVER" ] && [ "$TAKEOVER_PAST" = 0 ]; then
  # The other panel keeps what it has; Deplo waits its turn somewhere free, on
  # LOOPBACK: an account-creation page on a certificate Deplo signed itself has
  # no business on the open internet, and a published port bypasses ufw.
  PROXY_BIND="127.0.0.1:"
  PANEL_PORT="$(kept_port takeover_panel_port || first_free_port 3000 3001 3002 3003)"
  HTTP_PORT="$(kept_port takeover_http_port || first_free_port 8080 8081 8090)"
  HTTPS_PORT="$(kept_port takeover_https_port || first_free_port 8443 8444 9443)"
  if [ -z "$PANEL_PORT" ] || [ -z "$HTTP_PORT" ] || [ -z "$HTTPS_PORT" ]; then
    pf_fail "No free port left for Deplo to wait on." \
      "Free one of 3000-3003, 8080-8090 or 8443-9443 and re-run."
    PANEL_PORT="${PANEL_PORT:-3001}"; HTTP_PORT="${HTTP_PORT:-8080}"; HTTPS_PORT="${HTTPS_PORT:-8443}"
  fi
  ok "Deplo waits on :$PANEL_PORT until the takeover" "proxy on $HTTP_PORT/$HTTPS_PORT"
fi

# This machine's own agent links to the panel on this loopback port (ADR-0040) and
# saves it, so it is chosen once and kept. None of the takeover's panel ports.
pick_link_port() {
  local kept; kept="$(state_get link_port || true)"
  if [ -n "$kept" ]; then printf '%s' "$kept"; return 0; fi
  first_free_port 3101 3102 3103 3104
}
LINK_PORT="$(pick_link_port)"
LINK_PORT="${LINK_PORT:-3101}"

for p in $HTTP_PORT $HTTPS_PORT $PANEL_PORT $LINK_PORT; do
  PORT_STATE=0
  port_in_use "$p" || PORT_STATE=$?
  case "$PORT_STATE" in
    2) pf_warn "Cannot tell whether the ports are free (no ss or netstat on this host)."; break ;;
    1) ok "Port $p free" ;;
    0)
      if ours_holds_port "$p"; then
        ok "Port $p held by Deplo itself"
      else
        HOLDER="$(port_holder "$p")"
        pf_fail "Port $p is already in use${HOLDER:+ by $HOLDER}." \
          "Deplo needs $HTTP_PORT and $HTTPS_PORT for Traefik and $PANEL_PORT and $LINK_PORT for the dashboard. Free it and re-run."
      fi
      ;;
  esac
done

# Address kind -----------------------------------------------------------------
# An update keeps the kind the install chose: the generated address, and every
# link to it, is built from it. Only a flag is held to strictly - a kept choice
# the server no longer has (its IPv4 was removed) falls back to the one it does.
FAMILY_FLAG="$IP_FAMILY"
if [ -z "$IP_FAMILY" ] && [ -f "$ENV_FILE" ]; then
  IP_FAMILY="$(grep '^DEPLO_IP_FAMILY=' "$ENV_FILE" | cut -d= -f2- || true)"
fi
case "${IP_FAMILY:-}" in
  "" | ipv4 | ipv6) ;;
  *) pf_fail "'$IP_FAMILY' is not a kind of address." "Use --ipv4 or --ipv6."; FAMILY_FLAG=""; IP_FAMILY="" ;;
esac
if ! resolve_ip_family; then
  [ -z "$FAMILY_FLAG" ] || pf_fail \
    "This server has no $([ "$FAMILY_FLAG" = ipv6 ] && echo IPv6 || echo IPv4) address the internet can reach, so --$FAMILY_FLAG cannot be used." \
    "Leave the flag out and the installer uses the kind this server has."
  IP_FAMILY=""
  resolve_ip_family || true
fi
DNS_RECORD=A
[ "$IP_FAMILY" = ipv6 ] && DNS_RECORD=AAAA

# ghcr.io and github.com have no IPv6 address, so an IPv6-only server reaches
# them through public NAT64 - set up here, because every step after needs it.
NAT64_PENDING=false
if [ "$IPV6_ONLY" = true ] && [ "${DEPLO_SKIP_NET_CHECKS:-0}" != 1 ]; then
  if [ "$CHECK_ONLY" != true ]; then
    ensure_nat64 || PF_FAIL=$((PF_FAIL + 1))
    if [ "$IMAGE_PINNED" = false ] && { [ "$DEPLO_VERSION" = latest ] || [ "${VERSION_UNKNOWN:-false}" = true ]; }; then
      resolve_version
      route_through_stops
      DEPLO_IMAGE="ghcr.io/deplocloud/deplo:${DEPLO_VERSION}"
    fi
  elif ! reaches_over_ipv6 https://ghcr.io/v2/; then
    NAT64_PENDING=true
    pf_warn "This server has IPv6 only, and ghcr.io and github.com have no IPv6 address." \
      "The install reaches them through public NAT64 (DEPLO_NAT64_DNS picks your own)."
  fi
fi

# Reachability -----------------------------------------------------------------
if [ "${DEPLO_SKIP_NET_CHECKS:-0}" = 1 ]; then
  skip "Network checks skipped (DEPLO_SKIP_NET_CHECKS=1)"
else
  spin_start "Checking outbound connectivity"
  NET_BAD=""
  [ "$NAT64_PENDING" = true ] || can_reach "https://ghcr.io/v2/" || NET_BAD="$NET_BAD ghcr.io"
  command -v docker >/dev/null 2>&1 || can_reach "https://download.docker.com" || NET_BAD="$NET_BAD download.docker.com"
  spin_kill
  if [ -n "$NET_BAD" ] && [ "$TAKEOVER_WORKER" = true ]; then
    pf_warn "Cannot reach:$NET_BAD." "The takeover goes on: Deplo's image is already on this machine."
  elif [ -n "$NET_BAD" ]; then
    pf_fail "Cannot reach:$NET_BAD." "Deplo pulls its image from ghcr.io. Check egress, a proxy, or a firewall."
  elif [ "$NAT64_PENDING" != true ]; then
    ok "Outbound HTTPS reaches ghcr.io"
  fi
fi
# Going on would put the installed version back and call it an update.
if [ "${VERSION_UNKNOWN:-false}" = true ] && [ "$FIRST_INSTALL" = false ] && [ "$NAT64_PENDING" = false ]; then
  pf_fail "GitHub did not say which version of Deplo is the newest." "Try again in a few minutes, or name one with --version <version>."
fi

# The IPv4 is asked of the internet too: behind NAT the host's own is private.
V4_LOCAL=""
PUBLIC_IP=""
if [ -n "$HOST_V4" ] || [ -z "$HOST_V6" ]; then
  V4_LOCAL="$(detect_ip)"
  [ "${DEPLO_SKIP_NET_CHECKS:-0}" = 1 ] || PUBLIC_IP="$(detect_public_ip || true)"
fi
SERVER_IPV4="${PUBLIC_IP:-$V4_LOCAL}"
SERVER_IPV6="$HOST_V6"
if [ "$IP_FAMILY" = ipv6 ]; then
  SERVER_IP="$HOST_V6"
  TARGET_IP="$HOST_V6"
  if [ "$IPV6_ONLY" = true ]; then
    ok "Address: $HOST_V6" "IPv6 only"
  else
    ok "Address: $HOST_V6" "IPv6, chosen over $SERVER_IPV4"
  fi
else
  SERVER_IP="$V4_LOCAL"
  TARGET_IP="${PUBLIC_IP:-$SERVER_IP}"
  if [ -n "$PUBLIC_IP" ] && [ "$PUBLIC_IP" != "$SERVER_IP" ]; then
    ok "Address: $SERVER_IP on this network, $PUBLIC_IP from the internet"
    is_private_ip "$SERVER_IP" && note "This host is behind NAT - forward $HTTP_PORT and $HTTPS_PORT to $SERVER_IP."
  else
    ok "Address: $SERVER_IP" "${HOST_V6:+IPv6 too: --ipv6 serves on it instead}"
  fi
fi

# The dashboard's own address when nobody gives it a domain. deplo.site is public
# wildcard DNS: a host whose last label before .deplo.site is an IPv4 in hex, or
# v6-<its IPv6>, resolves to that address, with nothing to set up. Same shape
# lib/deploy/domains.ts mints for apps, so the panel and the apps on it read alike.
FALLBACK_HOST="deplo-$(ip_label "$TARGET_IP" || ip_hex 127.0.0.1).deplo.site"

# What the panel serves RIGHT NOW. Its settings page moves the panel's address and
# its certificate contact by rewriting the proxy's stack file, never this .env, so
# re-rendering from .env put a panel on its own domain back on the generated host.
live_panel_route() { # the host of the deplo-panel router
  [ -f "$TRAEFIK_COMPOSE" ] || return 0
  awk '
    /Host\(`/ { sub(/^.*Host\(`/, ""); sub(/`\).*$/, ""); print; exit }
  ' "$TRAEFIK_COMPOSE"
}
# The Cloudflare Tunnel connector the panel runs beside its proxy, carried over as it is:
# nothing here renders it. KEEP IN SYNC with TUNNEL_SERVICE in lib/deploy/panel-tunnel-stack.ts.
live_tunnel_service() {
  [ -f "$TRAEFIK_COMPOSE" ] || return 0
  awk '$0 == "  deplo-tunnel:" { f = 1; print; next } f && !/^    / { exit } f' "$TRAEFIK_COMPOSE"
}
# Every app's Cloudflare Tunnel connector, carried over the same way: they serve apps, not the
# panel, so they always stay. KEEP IN SYNC with appTunnelService in lib/deploy/panel-tunnel-stack.ts.
live_dns_tunnel_services() {
  [ -f "$TRAEFIK_COMPOSE" ] || return 0
  awk '/^  deplo-dns-tunnel-[a-z0-9]+:$/ { f = 1; print; next } f && /^    / { print; next } { f = 0 }' "$TRAEFIK_COMPOSE"
}
live_acme_email() {
  [ -f "$TRAEFIK_COMPOSE" ] || return 0
  sed -n 's/.*--certificatesresolvers\.letsencrypt\.acme\.email=//p' "$TRAEFIK_COMPOSE" | head -1
}
live_panel_fallback() { # the host of the deplo-panel-fallback router, when the proxy routes one
  [ -f "$TRAEFIK_COMPOSE" ] || return 0
  awk '
    /^[[:space:]]*deplo-panel-fallback:[[:space:]]*$/ { f = 1; next }
    f && /Host\(`/ { h = $0; sub(/^.*Host\(`/, "", h); sub(/`\).*$/, "", h); print h; exit }
    f && /^[[:space:]]*deplo-[a-z-]+:[[:space:]]*$/ { exit }
  ' "$TRAEFIK_COMPOSE"
}
# Whether a generated host embeds one of this machine's addresses, its own or the one the internet sees.
names_this_machine() {
  local ip label
  for ip in "$V4_LOCAL" "$PUBLIC_IP" "$HOST_V6"; do
    [ -n "$ip" ] && label="$(ip_label "$ip")" || continue
    case "$1" in "deplo-$label.deplo.site" | "deplo-$label.nip.io" | "deplo-$label.sslip.io") return 0 ;; esac
  done
  return 1
}

# The public address did not answer this time, and the host embeds a public IPv4: behind NAT it may still be ours.
maybe_public_address() {
  [ -n "$V4_LOCAL" ] && [ -z "$PUBLIC_IP" ] || return 1
  case "$1" in *-v6-*) return 1 ;; esac
  ! private_generated_host "$1"
}

# An update keeps the backup address the proxy routes, and keeps it off when it was turned off (#234). It
# is named again only by a run that moves to the other kind of address, or once it names this machine no more.
FALLBACK_OFF=false
adopt_live_fallback() {
  [ "$MODE" = update ] || return 0
  [ -z "$FAMILY_FLAG" ] || [ "$FAMILY_FLAG" = "$(grep '^DEPLO_IP_FAMILY=' "$ENV_FILE" 2>/dev/null | cut -d= -f2- || true)" ] || return 0
  local panel host
  panel="$(live_panel_route)"
  [ -n "$panel" ] || return 0
  host="$(live_panel_fallback)"
  if [ -z "$host" ]; then
    # One router on the generated host: the panel is served on its backup address. Otherwise it was turned off.
    is_generated_host "$panel" || { FALLBACK_OFF=true; return 0; }
    host="$panel"
  fi
  [ "${DEPLO_SKIP_NET_CHECKS:-0}" = 1 ] || names_this_machine "$host" || maybe_public_address "$host" || return 0
  FALLBACK_HOST="$host"
}

# The domain, before Let's Encrypt is asked for anything -------------------------
# A certificate ordered for a name that does not point here fails the HTTP-01
# challenge and eats a rate limit that lasts an hour. Resolve it first.
if [ -n "${DEPLO_DOMAIN:-}" ]; then
  TYPED_DOMAIN="$DEPLO_DOMAIN"
  DEPLO_DOMAIN="$(domain_host "$TYPED_DOMAIN")"
  case "$DEPLO_DOMAIN" in
    "" | *[!a-z0-9.:-]*)
      err "'$TYPED_DOMAIN' is not a domain. Pass one like panel.example.com."
      UI_ERR_SEEN=1
      exit 1 ;;
  esac
fi
adopt_live_panel_route() {
  [ "$MODE" = update ] && [ -z "${DEPLO_DOMAIN:-}" ] && [ -f "$ENV_FILE" ] || return 0
  local host
  host="$(live_panel_route)"
  # Nothing to read from: an instance installed before the panel owned its route.
  if [ -z "$host" ]; then
    DEPLO_DOMAIN="$(grep '^DEPLO_DOMAIN=' "$ENV_FILE" | cut -d= -f2- || true)"
    return 0
  fi
  LIVE_PANEL_HOST="$host"
  # A generated host is not a domain: storing it as one would pin the panel to an
  # IP that moves, or to the kind of address this run is moving off.
  is_generated_host "$host" || DEPLO_DOMAIN="$host"
}
adopt_live_panel_route
adopt_live_fallback
TRAEFIK_DNS_TUNNEL_SERVICES="$(live_dns_tunnel_services)"
# The tunnel serves one name: it stays only while the panel stays on it.
TRAEFIK_TUNNEL_SERVICE=""
if [ -n "${DEPLO_DOMAIN:-}" ] && [ "$DEPLO_DOMAIN" = "${LIVE_PANEL_HOST:-}" ]; then
  TRAEFIK_TUNNEL_SERVICE="$(live_tunnel_service)"
fi

# An IPv4 is served on the proxy's own certificate. No route takes an IPv6 or a malformed one.
if [ -n "${DEPLO_DOMAIN:-}" ] && ! is_ipv4 "$DEPLO_DOMAIN" && { ip_hex "${DEPLO_DOMAIN}" || ip_label "${DEPLO_DOMAIN}"; } >/dev/null 2>&1; then
  pf_warn "'$DEPLO_DOMAIN' is not an address the dashboard can use, so it stays on https://$FALLBACK_HOST."
  DEPLO_DOMAIN=""
fi

if is_real_domain "${DEPLO_DOMAIN:-}"; then
  DOMAIN_IPS="$(resolve_target "$DEPLO_DOMAIN" | tr '\n' ' ' | sed 's/ *$//' || true)"
  if [ -n "$TRAEFIK_TUNNEL_SERVICE" ]; then
    ok "$DEPLO_DOMAIN $G_ARROW Cloudflare Tunnel"
  elif is_ipv4 "$DEPLO_DOMAIN"; then
    ok "$DEPLO_DOMAIN, HTTPS on Deplo's own certificate"
  elif [ -z "$DOMAIN_IPS" ]; then
    pf_warn "$DEPLO_DOMAIN does not resolve yet." \
      "Point its $DNS_RECORD record at $TARGET_IP.$([ "$FALLBACK_OFF" = true ] || printf ' The dashboard answers on https://%s meanwhile.' "$FALLBACK_HOST")"
  elif printf '%s' " $DOMAIN_IPS " | grep -q " $TARGET_IP "; then
    ok "$DEPLO_DOMAIN $G_ARROW $TARGET_IP"
  else
    pf_warn "$DEPLO_DOMAIN resolves to $DOMAIN_IPS, not $TARGET_IP." \
      "Let's Encrypt will fail the HTTP-01 challenge until the $DNS_RECORD record points here."
  fi
else
  if [ -n "${DEPLO_DOMAIN:-}" ]; then
    pf_warn "'$DEPLO_DOMAIN' is not a routable domain, so the dashboard stays on https://$FALLBACK_HOST."
    DEPLO_DOMAIN=""
  fi
  # The generated host is only an address if this network resolves it. Some
  # resolvers drop answers pointing into a private range (DNS rebind protection),
  # which is exactly what a generated host for a LAN address is.
  if [ "${DEPLO_SKIP_NET_CHECKS:-0}" != 1 ]; then
    case " $(resolve_target "$FALLBACK_HOST" | tr '\n' ' ') " in
      *" $TARGET_IP "*) ok "$FALLBACK_HOST $G_ARROW $TARGET_IP" ;;
      *) pf_warn "$FALLBACK_HOST does not resolve from this host." \
           "The generated host needs public DNS. If this network blocks it, re-run with --domain <your domain>." ;;
    esac
  fi
fi

# Out of the branch: the panel is served over HTTPS either way now, so a
# certificate is ordered either way.
[ "${DEPLO_SKIP_NET_CHECKS:-0}" = 1 ] || can_reach "https://acme-v02.api.letsencrypt.org/directory" \
  || pf_warn "Cannot reach Let's Encrypt." "Certificates will not issue until this host has outbound HTTPS to acme-v02.api.letsencrypt.org."

blank
if [ "$PF_FAIL" -gt 0 ]; then
  err "Preflight found $PF_FAIL blocking $(plural "$PF_FAIL" problem) and $PF_WARN $(plural "$PF_WARN" warning)."
  if [ "$CHECK_ONLY" != true ] && [ "$FORCE" != true ]; then
    note "Fix them and re-run, or pass --force to install anyway."
    exit 1
  fi
elif [ "$PF_WARN" -gt 0 ]; then
  warn "Preflight passed with $PF_WARN $(plural "$PF_WARN" warning)."
else
  ok "Preflight passed."
fi

if [ "$CHECK_ONLY" = true ]; then
  blank
  note "Nothing was changed. Re-run without --check to install."
  # Piped from curl, this script IS stdin, and exiting here leaves curl writing
  # into a closed pipe - which it reports as "curl: (23)" under the summary.
  # Draining what is left costs nothing and keeps the last line honest.
  [ -t 0 ] || cat >/dev/null 2>&1 || true
  [ "$PF_FAIL" -gt 0 ] && exit 1
  exit 0
fi
