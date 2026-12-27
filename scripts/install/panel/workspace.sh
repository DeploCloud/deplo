# ==============================================================================
# 2. Workspace, secrets and the platform network
# ==============================================================================
phase "Workspace"

step "Preparing $DEPLO_DIR and the 'deplo' network"
mkdir -p "$DEPLO_DIR/traefik" "$DEPLO_DIR/data" "$DEPLO_DIR/acme" "$CERT_DIR"
# shellcheck disable=SC2046
docker network inspect deplo >/dev/null 2>&1 || docker network create $(ipv6_net_flag) deplo >&9 2>&9
ensure_networks_ipv6
touch "$DEPLO_DIR/acme/acme.json"
chmod 600 "$DEPLO_DIR/acme/acme.json"
ensure_default_cert || warn "Could not mint the fallback certificate; Traefik will use its own, which changes at every restart."

# The contact is editable from the panel, which writes it into the proxy's command
# line: read it back, or an update resets it to admin@<host> behind the operator.
# The admin@<old host> Deplo made up is dropped, so it follows the panel to a new host.
live_acme_contact() {
  local email old
  email="$(live_acme_email)"
  [ -n "$email" ] || email="$(grep '^ACME_EMAIL=' "$ENV_FILE" | cut -d= -f2- || true)"
  for old in "$(live_panel_route | cut -d' ' -f1)" "$(live_panel_fallback)" \
    "$(grep '^DEPLO_DOMAIN=' "$ENV_FILE" | cut -d= -f2- || true)"; do
    [ -n "$old" ] && [ "$email" = "admin@$old" ] && return 0
  done
  printf '%s' "$email"
}
if [ -z "${ACME_EMAIL:-}" ] && [ -f "$ENV_FILE" ]; then
  ACME_EMAIL="$(live_acme_contact)"
fi

# Let's Encrypt sends expiry notices here, so admin@<the panel's own host> beats
# a placeholder nobody reads - and beats admin@example.com, which Let's Encrypt
# refuses as a contact, taking ACME registration and every certificate on this
# host with it. Changeable from the panel afterwards, and never asked for.
if [ -z "${ACME_EMAIL:-}" ]; then
  if is_real_domain "${DEPLO_DOMAIN:-}" && ! is_ipv4 "$DEPLO_DOMAIN"; then
    ACME_EMAIL="admin@$DEPLO_DOMAIN"
  else
    ACME_EMAIL="admin@$FALLBACK_HOST"
  fi
fi

# Generate secrets once; reuse them on subsequent runs (so updates never rotate).
trace_off                        # DEPLO_SECRET and the database password below
if [ ! -f "$ENV_FILE" ]; then
  # In a subshell: a umask left behind makes every later file root-only, the DNS cache's included.
  (
    umask 077
    {
      echo "DEPLO_VERSION=$DEPLO_VERSION"
      echo "DEPLO_DOMAIN=${DEPLO_DOMAIN:-}"
      echo "ACME_EMAIL=$ACME_EMAIL"
      echo "DEPLO_SECRET=$(openssl rand -base64 48 | tr -d '\n')"
      echo "DEPLO_DB_PASSWORD=$(openssl rand -base64 24 | tr -d '/+=\n')"
    } > "$ENV_FILE"
  )
  chmod 600 "$ENV_FILE"
fi
trace_on

# A domain (or an ACME address) supplied on a re-run is an EDIT, not a no-op: it
# is the documented way to move the panel onto a domain you own, and silently
# keeping the old value would make the flag a lie.
env_put() {
  local key="$1" val="$2" tmp
  [ -n "$val" ] || return 0
  grep -q "^$key=$val\$" "$ENV_FILE" 2>/dev/null && return 0
  tmp="$(mktemp)"
  { grep -v "^$key=" "$ENV_FILE" || true; printf '%s=%s\n' "$key" "$val"; } >"$tmp"
  install -m 0600 "$tmp" "$ENV_FILE"; rm -f "$tmp"
  ok "$key set to $val"
}
env_put DEPLO_DOMAIN "${DEPLO_DOMAIN:-}"
env_put ACME_EMAIL "${ACME_EMAIL:-}"
env_put DEPLO_IP_FAMILY "$IP_FAMILY"
if [ "${DEPLO_HOSTING:-0}" = 1 ]; then
  env_put DEPLO_PROFILE hosting
  [ "${NO_USERNS_REMAP:-0}" != 1 ] || env_put DEPLO_NO_USERNS_REMAP 1
fi

# The token that lets THIS machine enroll itself as a server (agent 0). Appended
# rather than written in the block above so an instance installed before host
# enrollment existed gets one by re-running this script - which is also the
# documented repair when the enrollment at the end of this script fails.
# Deplo reads it from its environment and arms a one-time bootstrap on the server
# row; the agent installer below presents the same token to claim it.
trace_off                        # the enrollment token, here and at its one use
if ! grep -q '^DEPLO_HOST_BOOTSTRAP_TOKEN=' "$ENV_FILE"; then
  echo "DEPLO_HOST_BOOTSTRAP_TOKEN=$(openssl rand -base64 32 | tr -d '/+=\n')" >> "$ENV_FILE"
fi
HOST_TOKEN="$(grep '^DEPLO_HOST_BOOTSTRAP_TOKEN=' "$ENV_FILE" | cut -d= -f2- || true)"
trace_on

# The key that gates the first-account wizard, so the panel is claimed by whoever
# ran this script rather than by whoever reaches /setup first. Kept across re-runs
# so an update never rotates it; an EMPTY one is replaced, so no install is ever
# left open to whoever arrives first. It stops mattering once an account exists.
trace_off
if ! grep -q '^DEPLO_SETUP_KEY=.' "$ENV_FILE"; then
  SETUP_TMP="$(mktemp)"
  { grep -v '^DEPLO_SETUP_KEY=' "$ENV_FILE" || true; echo "DEPLO_SETUP_KEY=$(openssl rand -hex 16)"; } >"$SETUP_TMP"
  install -m 0600 "$SETUP_TMP" "$ENV_FILE"; rm -f "$SETUP_TMP"
fi
SETUP_KEY="$(grep '^DEPLO_SETUP_KEY=' "$ENV_FILE" | cut -d= -f2- || true)"
trace_on
# This box's own name, for the server card. Read here because Deplo runs in a
# container, where `hostname` answers with a random container id.
HOST_NAME="$(hostname 2>/dev/null || cat /proc/sys/kernel/hostname 2>/dev/null || echo "")"
ok "Workspace ready" "secrets in $ENV_FILE"
state_set link_port "$LINK_PORT"

# The takeover, now that there is a directory to remember it in. The copy of this
# script is what makes every "re-run it" instruction below true, including from a
# terminal that has since been closed.
if [ -n "$TAKEOVER" ]; then
  [ -n "$TAKEOVER_STATE" ] || TAKEOVER_STATE=pending
  state_set takeover "$TAKEOVER_STATE"
  state_set takeover_platform "$TAKEOVER"
  state_set takeover_panel_port "$PANEL_PORT"
  state_set takeover_http_port "$HTTP_PORT"
  state_set takeover_https_port "$HTTPS_PORT"
  if [ -f "${BASH_SOURCE[0]:-}" ]; then
    install -m 0700 "${BASH_SOURCE[0]}" "$DEPLO_DIR/install.sh" 2>/dev/null || true
  elif [ ! -f "$DEPLO_DIR/install.sh" ]; then
    curl -fsSL "$INSTALLER_URL" -o "$DEPLO_DIR/install.sh" 2>&9 \
      && chmod 700 "$DEPLO_DIR/install.sh" || true
  fi
fi

# The domain and the contact are NOT re-read from .env here: both were resolved
# above, off the proxy's own file, which is the one actually serving.

# Loopback ONLY: on the server's address :3000 is a login page with no TLS. It stays for the
# agent's call-home and an SSH tunnel back in; :3001 is this machine's own agent link (ADR-0040).
# Everything else reaches the panel through Traefik.
panel_ports() {
  printf '    ports:\n      - "127.0.0.1:%s:3000"\n      - "127.0.0.1:%s:3001"' "$PANEL_PORT" "$LINK_PORT"
}
DEPLO_EXPOSE="$(panel_ports)"

# The panel's own route is a Traefik FILE-provider config, not labels on this
# container - and that difference is the whole point. A container's compose file
# belongs to this installer and no agent RPC can rewrite it, so a panel published
# by labels can never be changed from the panel: not its address, not whether it
# orders a certificate. A dynamic-config file is something Deplo is already
# allowed to write - it is how custom certificates are installed.
#
# KEEP IN SYNC with `withPanelRoute` in lib/deploy/traefik-stack.ts, which reads
# and rewrites exactly this shape (install-script/panel-route.test.ts holds the two
# together): it replaces the `deplo-panel` routers, each with its `-link` sibling,
# and the services in place and leaves the rest of the file alone, which is what
# keeps the fallback router below alive across an edit from the panel. `priority: 2` keeps a
# Host-only router a true fallback so any more-specific PathPrefix router on the
# same host (an app's path override)
# outranks it - Traefik would otherwise default it to its rule-string length and
# shadow them. Traefik reaches the panel over the `deplo` network at the service's
# own name: `deplo` is the PLATFORM's network - Traefik and the panel, nothing
# else - since apps moved to one per Environment (ADR-0028).
if is_real_domain "$DEPLO_DOMAIN"; then
  USE_DOMAIN=true
  PANEL_HOST="$DEPLO_DOMAIN"
else
  USE_DOMAIN=false
  PANEL_HOST="$FALLBACK_HOST"
fi

# The dashboard's one address, before and after a takeover. While another panel
# still holds 443 Deplo's proxy sits on a loopback port nobody opens: the way in
# is the same host over http, through that panel's proxy (takeover_side_door),
# and the cutover changes nothing about the panel but who answers on 443.
panel_url() { local s=https; [ "${PANEL_HTTPS:-true}" = true ] || s=http; printf '%s://%s' "$s" "$PANEL_HOST"; }
PUBLIC_URL="$(panel_url)"

# The first-account link. Takes the base as an argument because during a takeover
# the way in is the side door.
setup_url() {
  local base="${1:-$PUBLIC_URL}"
  [ -n "$SETUP_KEY" ] || { printf '%s/setup' "$base"; return; }
  printf '%s/setup?key=%s' "$base" "$SETUP_KEY"
}

# Step 1 of "Next": the setup link, or the panel itself when --owner-email already
# made the account.
first_url() { if [ "${OWNER_CREATED:-false}" = true ]; then printf '%s' "${1:-$PUBLIC_URL}"; else setup_url "$@"; fi; }
first_action() { if [ "${OWNER_CREATED:-false}" = true ]; then printf 'sign in as %s' "$OWNER_EMAIL"; else printf 'create your account'; fi; }

# Is there still a first account to create? The link stops working the moment one
# exists, so an update of a claimed instance must not print it. Unreadable
# database (fresh install, container not up yet) counts as pending, which is what
# a first install is.
setup_pending() {
  local n i
  # Retried: on an UPDATE this runs seconds after Postgres was recreated, and a
  # database that is not answering yet would read as "no account" and print a
  # link that has been dead for months.
  for i in 1 2 3 4 5; do
    n="$(docker exec deplo-postgres-1 psql -U deplo -d deplo -tAc \
      'select count(*) from users' 2>/dev/null || true)"
    [ -n "$n" ] && break
    sleep 1
  done
  [ -z "$n" ] || [ "$n" = 0 ]
}

# The route every address falls back to. An app that is stopped, crashed or still
# building takes its own router with it, and Traefik has 404 as its only answer for
# a host nothing claims - which reads as "this site does not exist". `priority: 1`
# puts it under every real route (a Host rule's own priority is its length), and
# websecure only: :80 redirects there already, at that same priority.
offline_router() {
  printf '          deplo-offline:\n            rule: HostRegexp(`^.+$`)\n            entryPoints:\n              - websecure\n            service: deplo-panel\n            priority: 1\n            middlewares:\n              - deplo-offline\n            tls: {}\n'
  printf '        middlewares:\n          deplo-offline:\n            replacePath:\n              path: /api/offline\n'
}

# One router per host, both onto the one service. Unquoted scalars on purpose:
# this is byte-for-byte what `withPanelRoute` re-renders, so the first edit from
# the panel produces no spurious diff in the file an operator may be reading on
# the host.
# No ACME while the proxy waits on an interim port: it cannot answer the HTTP-01
# challenge without :80, and five failed tries lock the name at Let's Encrypt for
# an hour - exactly the hour the cutover then needs it. The default certificate
# serves the loopback port meanwhile; the cutover re-renders with the resolver.
panel_router() { # $1 router name, $2 host
  local tls='            tls:\n              certResolver: letsencrypt\n' entry=websecure
  [ "$HTTPS_PORT" = 443 ] || tls='            tls: {}\n'
  ! own_certificate_host "$2" || tls='            tls: {}\n'
  # Only Cloudflare reaches a tunnel's name, and it serves the certificate itself.
  [ -z "${TRAEFIK_TUNNEL_SERVICE:-}" ] || [ "$1" != deplo-panel ] || tls='            tls: {}\n'
  # No `tls` key at all is what makes a route plain http - the opt-out the panel
  # writes, and which an update re-rendering it as websecure took away.
  [ "${PANEL_HTTPS:-true}" = true ] || { tls=''; entry=web; }
  printf '          %s:\n            rule: Host(`%s`)\n            entryPoints:\n              - %s\n            service: deplo-panel\n            priority: 2\n'"$tls" "$1" "$2" "$entry"
  # Servers link in on this same name (ADR-0040). Never a bare Path(): this proxy
  # routes every app too, and would take the path from all of them.
  printf '          %s-link:\n            rule: Host(`%s`) && Path(`/api/agent/link`)\n            entryPoints:\n              - %s\n            service: deplo-link\n            priority: 3\n'"$tls" "$1" "$2" "$entry"
}

# The certificates the operator installed from the panel live in this same file,
# in a config nothing here renders: carried over, or an update deletes them.
TRAEFIK_CUSTOM_CERTS="$(
  [ -f "$TRAEFIK_COMPOSE" ] || exit 0
  awk '$0 == "  deplo-certificates:" { f = 1; print; next } f && !/^    / { exit } f' "$TRAEFIK_COMPOSE"
)"

TRAEFIK_CONFIG_MOUNT="$(
  printf '    configs:\n      - source: deplo-panel\n        target: /deplo-dynamic/deplo-panel.yml\n        mode: 256'
  [ -n "$TRAEFIK_CUSTOM_CERTS" ] && printf '\n      - source: deplo-certificates\n        target: /deplo-dynamic/deplo-certificates.yml\n        mode: 256' || true
  [ -s "$DEFAULT_CERT_PEM" ] && printf '\n      - source: deplo-default-cert\n        target: /deplo-dynamic/deplo-default-cert.yml\n        mode: 256' || true
)"
# Read from the mount below rather than inlined: a PEM nested two block scalars
# deep is a file nobody can edit by hand without breaking it.
TRAEFIK_DEFAULT_CERT_CONFIG=""
TRAEFIK_CERT_MOUNT=""
if [ -s "$DEFAULT_CERT_PEM" ]; then
  TRAEFIK_DEFAULT_CERT_CONFIG="$(printf '  deplo-default-cert:\n    content: |\n      tls:\n        stores:\n          default:\n            defaultCertificate:\n              certFile: /deplo-certs/default.pem\n              keyFile: /deplo-certs/default-key.pem\n')"
  TRAEFIK_CERT_MOUNT="$(printf '      - %s:/deplo-certs:ro' "$CERT_DIR")"
fi
TRAEFIK_FILE_PROVIDER="$(printf '      - --providers.file.directory=/deplo-dynamic\n      - --providers.file.watch=true')"
# The generated host stays routed underneath the domain: it is the address that
# still answers when the domain, its DNS or its certificate is what broke, and it
# needs no proxy of its own to do it. Only when the panel IS that host is there
# one router, because two identical rules at one priority is a conflict.
render_traefik_panel_config() {
  TRAEFIK_PANEL_CONFIG="$(
    printf 'configs:\n  deplo-panel:\n    content: |\n      http:\n        routers:\n'
    panel_router deplo-panel "$PANEL_HOST"
    [ "$PANEL_HOST" = "$FALLBACK_HOST" ] || [ "${FALLBACK_OFF:-false}" = true ] \
      || panel_router deplo-panel-fallback "$FALLBACK_HOST"
    offline_router
    printf '        services:\n          deplo-panel:\n            loadBalancer:\n              servers:\n                - url: http://deplo:3000\n              passHostHeader: true\n'
    printf '          deplo-link:\n            loadBalancer:\n              servers:\n                - url: http://deplo:3001\n'
    [ -z "$TRAEFIK_CUSTOM_CERTS" ] || printf '%s\n' "$TRAEFIK_CUSTOM_CERTS"
    printf '%s' "$TRAEFIK_DEFAULT_CERT_CONFIG"
  )"
}
render_traefik_panel_config
