#!/usr/bin/env bash
#
# Deplo UNINSTALLER - the counterpart to install.sh.
#
# Takes Deplo off this machine: the control plane in /opt/deplo, the server
# agent, Traefik, the `deplo` network, and every container Deplo deployed here.
#
#   curl -fsSL https://<deplo>/uninstall.sh | sudo bash -s -- --yes
#
# It opens with an inventory of what it found, then either prints the exact
# commands it would run (the default) or runs them (--yes).
#
# What it NEVER touches: Docker Engine itself; /etc/docker/daemon.json, where the
# installer widened Docker's address pools (the original is next to it as
# daemon.json.deplo-bak); and any container Deplo did not label. Without
# --purge-data it also never deletes a volume, an image, /opt/deplo or the data
# directory - a decommission stays reversible until you say otherwise.
#
# Safe to run on a host that never had Deplo (every step is skipped when its
# target is absent) and safe to run twice.
set -Eeuo pipefail

DEPLO_DIR="/opt/deplo"
CP_COMPOSE="$DEPLO_DIR/docker-compose.yml"
CP_ENV="$DEPLO_DIR/.env"
CP_TRAEFIK_COMPOSE="$DEPLO_DIR/traefik/docker-compose.yml"

AGENT_BIN="/usr/local/bin/deplo-agent"
AGENT_DATA="/var/lib/deplo-agent"
UNIT="/etc/systemd/system/deplo-agent.service"
TRAEFIK_DIR="$AGENT_DATA/traefik"
STACKS_DIR="/data/stacks"

# Containers Deplo names explicitly (they carry no deplo.managed label, so the
# label sweep below would miss them): the reverse proxy, the page it shows for a
# suspended team (SUSPENDED_PAGE_SERVICE in lib/deploy/suspended-page-stack.ts)
# and the legacy SSH gateway pair (dev mode was removed from Deplo; hosts
# provisioned before the removal may still carry the two gateway containers, so
# the sweep stays).
NAMED_CONTAINERS=(deplo-traefik deplo-suspended deplo-dns-cache deplo-ssh-gateway deplo-ssh-gateway-proxy)

# The control plane's own containers, named by compose from the directory it
# lives in: /opt/deplo -> project `deplo`, /opt/deplo/traefik -> project `traefik`.
# Only used as a fallback when the compose files are already gone - `compose
# down` is the right way to stop a stack, this is the way to stop a stack whose
# file somebody deleted first.
CP_CONTAINERS=(deplo-deplo-1 deplo-postgres-1 traefik-deplo-socket-proxy-1)

# This install may have been a TAKEOVER of another panel, which is still on the
# machine and, past the cutover, stopped by us. See install.sh section 5b.
CP_STATE="$DEPLO_DIR/.install-state"
takeover_state() { [ -f "$CP_STATE" ] && sed -n "s/^takeover=//p" "$CP_STATE" | tail -n1 || true; }
takeover_platform() { [ -f "$CP_STATE" ] && sed -n "s/^takeover_platform=//p" "$CP_STATE" | tail -n1 || true; }
TAKEOVER="$(takeover_platform)"
TAKEOVER_STATE="$(takeover_state)"
# Its worker reruns install.sh at every boot until the cutover ends: left behind, Deplo comes back.
TAKEOVER_UNIT="/etc/systemd/system/deplo-takeover.service"

UI_LOG="${DEPLO_LOG_FILE:-/var/log/deplo-uninstall.log}"
UI_ACTION="uninstall"
# @include scripts/install/shared/ui.sh

APPLY=false
PURGE=false
PURGE_BACKUPS=false
# One line, one token, on purpose: the control plane serves this script at the
# legacy /uninstall-agent.sh URL with this flipped to `true`, so a one-liner
# copied into a runbook before uninstall.sh existed keeps meaning exactly what it
# meant then - remove the agent, leave the panel alone.
AGENT_ONLY=false

usage() {
  ui_title "Deplo Uninstaller"
  printf ' %bUsage%b\n' "$C_B" "$C_OFF"
  printf '   curl -fsSL https://<deplo>/uninstall.sh | sudo bash -s -- --yes\n\n'
  printf ' %bFlags%b\n' "$C_B" "$C_OFF"
  printf '   (none)           print exactly what would be removed, change nothing\n'
  printf '   --yes            actually do it\n'
  printf '   --agent-only     leave the control plane alone and remove only this\n'
  printf '                    host'"'"'s agent, its Traefik and the containers Deplo\n'
  printf '                    deployed here - what you run on a server you have\n'
  printf '                    just removed from the fleet in the dashboard\n'
  printf '   --purge-data     ALSO delete app/database volumes, images Deplo built,\n'
  printf '                    the stacks directory and /opt/deplo - which holds .env,\n'
  printf '                    and .env holds DEPLO_SECRET. IRREVERSIBLE.\n'
  printf '   --purge-backups  ALSO delete every backup artifact stored on this host.\n'
  printf '                    IRREVERSIBLE, and those are the last copies.\n'
  printf '   --plain          ASCII output, no colour\n'
  printf '   --no-color       colour off, keep the rest\n'
  printf '   --help\n\n'
}

WANT_HELP=false
for arg in "$@"; do
  case "$arg" in
    --yes|-y)        APPLY=true ;;
    --agent-only)    AGENT_ONLY=true ;;
    --purge-data)    PURGE=true ;;
    --purge-backups) PURGE_BACKUPS=true ;;
    --plain)         UI_FORCE_PLAIN=1 ;;
    --no-color)      UI_FORCE_NOCOLOR=1 ;;
    --help|-h)       WANT_HELP=true ;;
    *)
      ui_init
      err "Unknown flag '$arg'."
      note "--yes to execute, --agent-only to keep the control plane,"
      note "--purge-data / --purge-backups to also delete data, --help."
      exit 1
      ;;
  esac
done

ui_init
trap 'ui_cleanup' EXIT
trap 'spin_kill; printf "\n"; exit 130' INT
trap 'on_err $LINENO' ERR

$WANT_HELP && { usage; exit 0; }

if [ "$(id -u)" -ne 0 ]; then
  ui_title "Deplo Uninstaller"
  err "Removing system services needs root."
  note "Re-run it with sudo."
  exit 1
fi

# Past-tense, and only ever printed when something actually happened. In a dry
# run the printed `$ command` lines already say what WOULD happen - claiming
# "removed" there would be the same kind of lie this script exists to correct.
applied() { [ "$APPLY" = true ] && ok "$1"; return 0; }

# In dry-run every mutation is printed instead of executed, so the operator sees
# the exact commands before authorizing them. Everything below goes through run().
run() {
  if [ "$APPLY" = true ]; then
    "$@" >&9 2>&9 </dev/null || true
  else
    ui_log "     $ $*"
    [ "$UI_QUIET" = 1 ] || printf '     %b$ %s%b\n' "$C_DIM" "$*" "$C_OFF"
  fi
}

HAVE_DOCKER=false
command -v docker >/dev/null 2>&1 && HAVE_DOCKER=true

# The compose projects Deplo runs here (deplo-<slug>): read off the containers it labelled
# and the stacks the agent keeps.
deplo_projects() {
  {
    docker ps -a --filter label=deplo.managed=true --format '{{.Label "com.docker.compose.project"}}'
    for f in "$STACKS_DIR"/*.yml; do [ ! -f "$f" ] || printf 'deplo-%s\n' "$(basename "$f" .yml)"; done
  } 2>/dev/null | grep -E '^deplo-.' | sort -u | tr '\n' ' ' || true
}

# A volume is Deplo's by its compose project or by a name the agent gave it (deplo-<slug>-*,
# deplo-<slug>_*, a builder's cache), never by a prefix alone. $1 adds the panel's own volume by name.
deplo_volumes() {
  docker volume ls --format '{{.Name}} {{.Label "com.docker.compose.project"}}' 2>/dev/null |
    awk -v own="$(deplo_projects)" -v cp="${1:-}" '
      BEGIN { n = split(own, p, " "); for (i = 1; i <= n; i++) is[p[i]] = 1 }
      $1 == cp || ($2 in is) || $1 == "deplo.builder" || $1 ~ /^deplo-builder-team_[0-9a-f]+$/ { print $1; next }
      { for (k in is) if (index($1, k "-") == 1 || index($1, k "_") == 1) { print $1; next } }' || true
}

# The network of each team, environment and preview, and the ones a stack of Deplo's declares.
deplo_networks() {
  docker network ls --format '{{.Name}} {{.Label "com.docker.compose.project"}}' 2>/dev/null |
    awk -v own="$(deplo_projects)" '
      BEGIN { n = split(own, p, " "); for (i = 1; i <= n; i++) is[p[i]] = 1 }
      ($2 in is) || $1 ~ /^deplo-(env-environ_|team-team_)[0-9a-f]+$/ || $1 ~ /^deplo-preview-.+__pr-[0-9]+$/ { print $1 }' || true
}

if [ "$AGENT_ONLY" = true ]; then
  ui_title "Deplo Uninstaller - this host's agent only" \
    "Removes this host's Deplo agent and what it runs. The dashboard is left alone."
elif [ "$APPLY" = true ]; then
  ui_title "Deplo Uninstaller" \
    "Removes Deplo from this machine. Your data stays unless you pass --purge-data."
else
  ui_title "Deplo Uninstaller" \
    "Shows exactly what would be removed. Nothing changes without --yes."
fi

# ==============================================================================
# 0. What is actually here
# ==============================================================================
# A destructive tool that opens by naming what it found is a different tool from
# one that opens by asking for confirmation of an abstraction.
phase "Found on this host"

if [ -n "$TAKEOVER" ] && [ "$TAKEOVER_STATE" != removed ]; then
  ok "This Deplo was replacing $TAKEOVER" "still on this machine, untouched"
fi

INV_CP=false; INV_AGENT=false
[ -f "$CP_COMPOSE" ] && INV_CP=true
{ [ -f "$UNIT" ] || [ -f "$AGENT_BIN" ]; } && INV_AGENT=true

if [ "$INV_CP" = true ]; then ok "Deplo control plane" "$DEPLO_DIR"; else skip "No Deplo control plane"; fi
if [ "$INV_AGENT" = true ]; then ok "Deplo server agent" "$AGENT_DATA"; else skip "No server agent"; fi

MANAGED_N=0
VOL_N=0
VOLS=""
NETS=""
if [ "$HAVE_DOCKER" = true ]; then
  MANAGED_N="$(docker ps -aq --filter label=deplo.managed=true 2>/dev/null | wc -l | tr -d ' ' || true)"
  # Read now, while the containers still name the stacks. `compose down -v`
  # takes the panel's own volume, so it is named here only when its compose file is gone.
  CP_VOLUME=""
  [ "$AGENT_ONLY" = true ] || [ -f "$CP_COMPOSE" ] || CP_VOLUME="deplo_deplo-postgres"
  VOLS="$(deplo_volumes "$CP_VOLUME")"
  NETS="$(deplo_networks)"
  VOL_N="$(printf '%s' "$VOLS" | grep -c . || true)"
  if [ "${MANAGED_N:-0}" -gt 0 ]; then ok "$MANAGED_N container(s) Deplo deployed here"; else skip "No containers Deplo deployed here"; fi
  if [ "${VOL_N:-0}" -gt 0 ]; then ok "$VOL_N Deplo volume(s)" "your apps' and databases' data"; fi
else
  skip "Docker is not installed on this host"
fi

BACKUP_SZ=""
if [ -d /data/backups ]; then
  BACKUP_SZ="$(du -sh /data/backups 2>/dev/null | awk '{print $1}' || true)"
  ok "Backup artifacts" "/data/backups${BACKUP_SZ:+, $BACKUP_SZ}"
fi

blank
if [ "$APPLY" = true ]; then
  if [ "$AGENT_ONLY" = true ]; then
    warn "Removing the Deplo agent from this host."
  else
    warn "Removing Deplo from this host."
  fi
else
  step "DRY RUN - nothing will be changed."
  note "These are the commands that --yes would run."
fi

# ==============================================================================
# 1. The control plane
# ==============================================================================
# First, and by `compose down` rather than `docker rm`: the panel and its
# Postgres must be stopped before Traefik and the `deplo` network go away under
# them. Skipped entirely with --agent-only.
phase "Control plane"

if [ "$AGENT_ONLY" != true ] && [ -f "$TAKEOVER_UNIT" ]; then
  step "Removing deplo-takeover.service"
  run systemctl disable --now deplo-takeover
  run rm -f "$TAKEOVER_UNIT"
  run systemctl daemon-reload
  applied "Takeover service removed"
fi

if [ "$AGENT_ONLY" = true ]; then
  if [ -f "$CP_COMPOSE" ]; then
    warn "--agent-only: the control plane in $DEPLO_DIR stays. Its Traefik does not -"
    note "which is the only thing serving it, so the panel stops answering until you"
    note "re-run install.sh. Until then it is reachable over an SSH tunnel:"
    note "  ssh -L 3000:localhost:3000 root@this-host, then open http://localhost:3000"
  else
    skip "No Deplo control plane on this host"
  fi
elif [ "$HAVE_DOCKER" = true ] && [ -f "$CP_COMPOSE" ]; then
  # -v ONLY under --purge-data: this is the volume that holds the panel's entire
  # database (deplo_deplo-postgres), so it goes when data goes, and not before.
  DOWN_ARGS=(down --remove-orphans)
  [ "$PURGE" = true ] && DOWN_ARGS=(down -v --remove-orphans)
  step "Stopping the Deplo control plane and its Postgres"
  run docker compose -f "$CP_COMPOSE" --env-file "$CP_ENV" "${DOWN_ARGS[@]}"
  if [ -f "$CP_TRAEFIK_COMPOSE" ]; then
    step "Stopping the control plane's Traefik and socket proxy"
    run docker compose -f "$CP_TRAEFIK_COMPOSE" --env-file "$CP_ENV" down --remove-orphans
  fi
  applied "Control plane stopped"
elif [ "$HAVE_DOCKER" = true ]; then
  # No compose file: either this host never ran a control plane, or somebody
  # deleted /opt/deplo before running this. Sweep the deterministic names so the
  # second case does not leave a panel running with nothing to stop it by.
  LEFTOVER=""
  for c in "${CP_CONTAINERS[@]}"; do
    docker ps -aq --filter "name=^${c}$" | grep -q . && LEFTOVER="$LEFTOVER $c"
  done
  if [ -n "$LEFTOVER" ]; then
    step "Removing control-plane containers left without their compose file"
    # shellcheck disable=SC2086 # word splitting is the point: one name per arg
    run docker rm -f $LEFTOVER
    applied "Control-plane containers removed"
  else
    skip "No Deplo control plane on this host"
  fi
else
  skip "No Deplo control plane on this host"
fi

# ==============================================================================
# 2. The agent service
# ==============================================================================
# Stop it FIRST: while it lives, systemd restarts it (Restart=always) and it
# keeps holding the docker socket.
phase "Server agent"

if [ -f "$UNIT" ] || systemctl list-unit-files deplo-agent.service >/dev/null 2>&1; then
  step "Stopping and disabling the deplo-agent service"
  run systemctl disable --now deplo-agent
  run rm -rf "$UNIT" "$UNIT.d"
  run systemctl daemon-reload
  applied "Agent service removed"
else
  skip "No deplo-agent service on this host"
fi

if [ -f "$AGENT_BIN" ]; then
  step "Removing the agent binary"
  run rm -f "$AGENT_BIN"
  applied "$AGENT_BIN removed"
else
  skip "No agent binary at $AGENT_BIN"
fi

# The agent's firewall outlives it: left behind, it keeps limiting and refusing containers' traffic.
remove_agent_network_rules() {
  local t tables=""
  if command -v nft >/dev/null 2>&1; then
    for t in deplo_bw deplo_egress deplo_hostguard; do
      nft list table inet "$t" >/dev/null 2>&1 && tables="$tables $t"
    done
  fi
  [ -n "$tables" ] || return 0
  step "Removing the agent's firewall rules"
  for t in $tables; do run nft delete table inet "$t"; done
  applied "Firewall rules removed"
}
remove_agent_network_rules

# A dedicated address comes back at every boot, also once another server has it.
ADDRESS_UNIT=/etc/systemd/system/deplo-addresses.service
remove_bound_addresses() {
  local addr dev
  [ -f "$ADDRESS_UNIT" ] || return 0
  step "Giving back the dedicated addresses"
  while read -r addr dev; do
    run ip addr del "$addr" dev "$dev"
  done < <(sed -n 's/^ExecStart=.* addr replace \([^ ]*\) dev \([^ ]*\).*/\1 \2/p' "$ADDRESS_UNIT")
  run systemctl disable --now deplo-addresses
  run rm -f "$ADDRESS_UNIT"
  run systemctl daemon-reload
  applied "Dedicated addresses removed"
}
remove_bound_addresses

# Only an IPv6-only server has these: its IPv4 through NAT64, and the DNS64 resolvers.
if [ -f /etc/systemd/system/deplo-clat.service ]; then
  step "Removing deplo-clat (IPv4 through NAT64)"
  run systemctl disable --now deplo-clat
  run rm -f /etc/systemd/system/deplo-clat.service /usr/local/sbin/deplo-clat
  run systemctl daemon-reload
  applied "deplo-clat removed"
fi
# The local DNS cache installs before 1.0.0 had: its container, the address interface + unit, the forward dir.
# resolv.conf is put back by the .deplo-bak restore just below.
if [ -f /etc/systemd/system/deplo-dns-iface.service ] \
  || docker ps -a --format '{{.Names}}' 2>/dev/null | grep -qx deplo-dns-cache; then
  step "Removing the local DNS cache"
  run docker rm -f deplo-dns-cache 2>/dev/null
  run systemctl disable --now deplo-dns-iface 2>/dev/null
  run rm -f /etc/systemd/system/deplo-dns-iface.service /usr/local/sbin/deplo-dns-iface
  run ip link del deplo-dns0 2>/dev/null
  run systemctl daemon-reload
  run rm -rf /var/lib/deplo-agent/dns-cache
  applied "DNS cache removed"
fi
if [ -f /etc/logrotate.d/deplo ]; then
  step "Removing the rotation of Deplo's logs"
  run rm -f /etc/logrotate.d/deplo
  applied "Log rotation removed"
fi
NAT64_LEFT=false
for f in /etc/systemd/resolved.conf.d/deplo-nat64.conf /etc/resolvconf/resolv.conf.d/head.deplo-bak \
  /etc/resolvconf.conf.deplo-bak /etc/resolv.conf.deplo-bak; do
  { [ -e "$f" ] || [ -L "$f" ]; } && NAT64_LEFT=true
done
if [ "$NAT64_LEFT" = true ]; then
  step "Putting back the DNS resolvers Deplo replaced with NAT64 ones"
  run rm -f /etc/systemd/resolved.conf.d/deplo-nat64.conf
  for f in /etc/resolvconf/resolv.conf.d/head /etc/resolvconf.conf /etc/resolv.conf; do
    { [ -e "$f.deplo-bak" ] || [ -L "$f.deplo-bak" ]; } || continue
    run rm -f "$f"
    run mv "$f.deplo-bak" "$f"
  done
  if systemctl is-active --quiet systemd-resolved 2>/dev/null; then
    run systemctl restart systemd-resolved
  elif command -v resolvconf >/dev/null 2>&1; then
    run resolvconf -u
  fi
  applied "DNS resolvers restored"
fi

# ==============================================================================
# 3. Containers Deplo runs on this host
# ==============================================================================
phase "Containers and networks"

# Deplo stopped the other panel to take its ports; leaving it stopped would hand
# back a machine serving nothing. The route Deplo dropped into its proxy goes too.
if [ -n "$TAKEOVER" ] && [ "$TAKEOVER_STATE" != removed ] && [ "$HAVE_DOCKER" = true ]; then
  # Dokploy runs its panel as a SWARM SERVICE, scaled to 0 by the cutover. Starting
  # its task container is not starting it back up.
  for svc in $(docker service ls --format '{{.Name}}' 2>/dev/null | grep -E '^dokploy(-postgres)?$' || true); do
    N="$(sed -n "s/^foreign_replicas_$svc=//p" "$CP_STATE" 2>/dev/null | tail -n1)"
    step "Scaling $svc back to ${N:-1}"
    run docker service update --detach --replicas "${N:-1}" "$svc"
  done
  FOREIGN="$(docker ps -aq --filter "name=^${TAKEOVER}" 2>/dev/null || true)"
  if [ -n "$FOREIGN" ]; then
    step "Starting $TAKEOVER again - it owned this machine before Deplo"
    # shellcheck disable=SC2086 # word splitting is the point: one id per arg
    run docker update --restart=unless-stopped $FOREIGN
    # shellcheck disable=SC2086
    run docker start $FOREIGN
  fi
  for f in /etc/dokploy/traefik/dynamic/deplo-setup.yml /data/coolify/proxy/dynamic/deplo-setup.yml; do
    if [ -f "$f" ]; then
      step "Removing the setup route Deplo added to $TAKEOVER"
      run rm -f "$f"
    fi
  done
fi

if [ "$HAVE_DOCKER" = true ]; then
  # Traefik first, via its compose file when we still have it, so the network is
  # left detached and the sweep below can drop it. On the control-plane host
  # $TRAEFIK_DIR is a symlink into /opt/deplo/traefik, which step 1 already took
  # down - `compose down` on a stopped project is a no-op, not an error.
  if [ -f "$TRAEFIK_DIR/docker-compose.yml" ]; then
    step "Stopping Traefik (deplo-traefik)"
    run docker compose -f "$TRAEFIK_DIR/docker-compose.yml" down
  fi
  for c in "${NAMED_CONTAINERS[@]}"; do
    if docker ps -aq --filter "name=^${c}$" | grep -q .; then
      step "Removing $c"
      run docker rm -f "$c"
    fi
  done

  # What the server agent builds in. Their caches are volumes, so those wait for --purge-data.
  BUILDERS="$({ docker ps -aq --filter label=deplo.builder; docker ps -aq --filter label=deplo.team-builder; } 2>/dev/null || true)"
  if [ -n "$BUILDERS" ]; then
    step "Removing $(printf '%s\n' "$BUILDERS" | wc -l | tr -d ' ') build container(s)"
    # shellcheck disable=SC2086
    run docker rm -f $BUILDERS
  fi

  # Every stack Deplo deploys - apps, databases, plus legacy dev containers from
  # before dev mode was removed - carries deplo.managed=true (lib/deploy/build.ts).
  # One label sweep gets all of them, and cannot touch a container Deplo did not create.
  MANAGED="$(docker ps -aq --filter label=deplo.managed=true 2>/dev/null || true)"
  if [ -n "$MANAGED" ]; then
    COUNT="$(printf '%s\n' "$MANAGED" | wc -l | tr -d ' ')"
    step "Removing $COUNT container(s) labelled deplo.managed=true"
    # shellcheck disable=SC2086 # word splitting is the point: one id per arg
    run docker rm -f $MANAGED
  else
    skip "No deplo.managed containers running"
  fi

  for n in deplo deplo_deplo-internal traefik_deplo-socket deplo-ssh-gateway_deplo-ssh-internal; do
    # The last two are compose-owned and normally went with their `down` above;
    # named here for the host whose compose files were deleted first.
    if docker network inspect "$n" >/dev/null 2>&1; then
      step "Removing the '$n' docker network"
      run docker network rm "$n"
    fi
  done
  if [ -n "$NETS" ]; then
    step "Removing $(printf '%s\n' "$NETS" | wc -l | tr -d ' ') network(s) of its teams and apps"
    # shellcheck disable=SC2086
    run docker network rm $NETS
  fi
  applied "Deplo containers and networks removed"
else
  skip "Docker is not installed - no containers or networks to remove"
fi

# ==============================================================================
# 4. Agent state
# ==============================================================================
phase "Agent state"

# Takes the mTLS materials AND the Traefik acme.json (issued certificates) with
# it. Called out explicitly because Let's Encrypt rate-limits re-issuance. On the
# control-plane host $AGENT_DATA/traefik is a SYMLINK into /opt/deplo, so this
# removes the link and never the certificates behind it.
run rm -f /etc/sysctl.d/60-deplo-inotify.conf
if [ -d "$AGENT_DATA" ]; then
  step "Removing $AGENT_DATA (mTLS certs + Traefik's acme.json)"
  run rm -rf "$AGENT_DATA"
  applied "Agent state removed"
else
  skip "No agent state at $AGENT_DATA"
fi

# ==============================================================================
# 5. Data - ONLY with --purge-data
# ==============================================================================
if [ "$PURGE" = true ]; then
  phase "Purging data"
  err "--purge-data: deleting volumes, images and data. This is irreversible."
  if [ "$AGENT_ONLY" != true ]; then
    err "$DEPLO_DIR/.env goes with it, and that file holds DEPLO_SECRET -"
    err "without it no backup artifact of this instance can ever be decrypted."
  fi
  if [ "$HAVE_DOCKER" = true ]; then
    # Read before the containers went. An agent-only uninstall leaves the panel
    # running, so deplo_deplo-postgres, its DATABASE, is never among them.
    if [ -n "$VOLS" ]; then
      step "Removing $(printf '%s\n' "$VOLS" | wc -l | tr -d ' ') Deplo volume(s)"
      # shellcheck disable=SC2086
      run docker volume rm $VOLS
    fi
    IMGS="$(docker images -q 'deplo/*' 2>/dev/null || true)"
    [ "$AGENT_ONLY" != true ] && IMGS="$IMGS $(docker images -q 'ghcr.io/deplocloud/deplo' 2>/dev/null || true)"
    IMGS="$(printf '%s' "$IMGS" | tr ' ' '\n' | grep -v '^$' || true)"
    if [ -n "$IMGS" ]; then
      step "Removing $(printf '%s\n' "$IMGS" | wc -l | tr -d ' ') image(s) Deplo built or pulled"
      # shellcheck disable=SC2086
      run docker rmi -f $IMGS
    fi
  fi
  step "Removing the stacks and dev directories"
  run rm -rf "$STACKS_DIR" /data/dev
  # The agent's tools and scratch files, by name: a folder holding anything else stays.
  step "Removing the agent's tools and scratch files"
  run rm -rf /data/build-policy.json /data/running-stacks.json /data/tools/{railpack,syft}-* /data/build-tmp/deplo-* \
    /data/inventory/deplo-inventory-* /data/backup-copies/copy-* /data/backup-holds
  run rmdir --ignore-fail-on-non-empty /data/tools /data/build-tmp /data/inventory /data/backup-copies
  if [ "$AGENT_ONLY" != true ] && [ -d "$DEPLO_DIR" ]; then
    step "Removing $DEPLO_DIR (.env with DEPLO_SECRET, the panel's data, acme.json)"
    run rm -rf "$DEPLO_DIR"
  fi
  applied "Data purged"
fi

# ==============================================================================
# 6. Backups - ONLY with --purge-backups
# ==============================================================================
# Its own flag rather than part of --purge-data: everything above can be rebuilt
# from a backup, and these ARE the backups.
if [ "$PURGE_BACKUPS" = true ]; then
  if [ -d /data/backups ]; then
    phase "Purging backups"
    err "--purge-backups: deleting the last copy of this host's data${BACKUP_SZ:+ ($BACKUP_SZ)}."
    step "Removing the backup store"
    run rm -rf /data/backups
    applied "Backups purged"
  else
    skip "No backups on this host"
  fi
fi

# ==============================================================================
# 7. What we deliberately left behind
# ==============================================================================
if [ "$APPLY" = true ]; then
  if [ "$AGENT_ONLY" = true ]; then
    card_open "This host is no longer a Deplo server"
  else
    card_open "Deplo is off this machine"
  fi
else
  card_open "Dry run finished - nothing was changed"
fi
card_kv "Kept" "Docker Engine, and every container Deplo did not label"
DAEMON_WAS=""
[ -f /etc/docker/daemon.json.deplo-bak ] && DAEMON_WAS=" (original: daemon.json.deplo-bak)"
card_kv "Kept" "/etc/docker/daemon.json$DAEMON_WAS"
if [ "$PURGE" != true ]; then
  if [ "$AGENT_ONLY" = true ]; then
    card_kv "Kept" "every deplo-* volume and image - your apps' and databases' DATA"
  else
    card_kv "Kept" "deplo-* volumes, images, $DEPLO_DIR - DATA and DEPLO_SECRET"
  fi
fi
[ "$PURGE_BACKUPS" != true ] && [ -d /data/backups ] && card_kv "Kept" "the backup store${BACKUP_SZ:+, $BACKUP_SZ}"
card_close

if [ "$APPLY" != true ]; then
  printf ' Re-run with %b--yes%b to execute.\n\n' "$C_B" "$C_OFF"
else
  note "Docker Engine stayed: Deplo installed it, but other things may use it now."
  note "Putting the address pools back needs a Docker restart, which stops every"
  note "container on this machine, so that one is your call."
  if [ "$PURGE" != true ]; then
    note "Re-run with --purge-data to delete the data too (irreversible)."
  fi
  if [ "$PURGE_BACKUPS" != true ] && [ -d /data/backups ]; then
    note "Re-run with --purge-backups to delete the backup store (irreversible)."
  fi
  printf '\n'
fi
