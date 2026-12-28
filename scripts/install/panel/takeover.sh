# ==============================================================================
# 5b. The takeover: wait for the wizard, then take the ports
# ==============================================================================
#
# The browser does the migration; this window does the part only root on the host
# can do - stopping the other platform, moving the ports, and restarting Docker so
# the address pools written during the install finally apply.

TAKEOVER_API="$AGENT_BOOTSTRAP_URL/api/takeover"

# The header goes to curl on stdin (-H @-): its argv is readable by every local user.
# Always in a pipeline, so the set +x stays in that subshell and the token out of the trace.
bearer_header() { set +x; printf 'Authorization: Bearer %s\n' "$HOST_TOKEN"; }

# The panel's own answer, or empty when it cannot be asked.
takeover_get() {
  bearer_header | curl -fsS --max-time 6 -H @- "$TAKEOVER_API" 2>&9 || true
}

takeover_field() {
  printf '%s' "$1" | sed -n "s/.*\"$2\":[[:space:]]*\"\{0,1\}\([^,\"}]*\)\"\{0,1\}.*/\1/p" | head -n1
}

takeover_post() { # $1 state, $2 the reason (failed only)
  local why code i=0
  why="$(printf '%s' "${2:-}" | tr '\n\r\t' '   ' | sed 's/\\/\\\\/g; s/"/\\"/g')"
  # Retried for two minutes: the panel restarts under the removal, and a report
  # that never arrived left the wizard a step behind the machine for good.
  while :; do
    code="$(bearer_header | curl -sS -o /dev/null -w '%{http_code}' --max-time 20 -X POST -H @- \
      -H 'Content-Type: application/json' -d "{\"state\":\"$1\",\"error\":\"$why\"}" "$TAKEOVER_API" 2>&9 || true)"
    case "$code" in 2* | 4*) return 0 ;; esac
    i=$((i + 1))
    [ "$i" -ge 24 ] && return 0
    sleep 5
  done
}

# The side door's routes: $1 the panel's host, $2 their http entrypoint. Servers
# added during the takeover link in through it too (ADR-0040).
side_door_config() {
  cat <<YAML
http:
  routers:
    deplo-setup:
      rule: Host(\`$1\`)
      entryPoints:
        - $2
      service: deplo-setup
    deplo-setup-link:
      rule: Host(\`$1\`) && Path(\`/api/agent/link\`)
      entryPoints:
        - $2
      service: deplo-setup-link
  services:
    deplo-setup:
      loadBalancer:
        servers:
          - url: http://deplo:3000
    deplo-setup-link:
      loadBalancer:
        servers:
          - url: http://deplo:3001
YAML
}

# A route dropped into the other platform's Traefik, which both watch and reload
# on their own. Additive, and taken away again at the cutover.
takeover_side_door() {
  local dir="" entry="" proxy="" host="$PANEL_HOST"
  # Their entrypoints are NOT called the same thing, and a router pinned to no
  # entrypoint at all binds to :443 too - where Dokploy's would order a
  # certificate for a name nobody is going to visit over https.
  case "$TAKEOVER" in
    dokploy) dir=/etc/dokploy/traefik/dynamic; entry=web; proxy=dokploy-traefik ;;
    coolify) dir=/data/coolify/proxy/dynamic; entry=http; proxy=coolify-proxy ;;
  esac
  if [ -z "$dir" ] || [ ! -d "$dir" ]; then
    printf 'not available - %s has no dynamic config directory here' "$FOREIGN_LABEL"
    return 0
  fi
  # The panel is published on loopback only, which a container cannot reach. Put
  # their proxy on the platform network and let it resolve the panel by name, the
  # same way ours does.
  docker network connect deplo "$proxy" >&9 2>&9 || true
  # Written whole and only when it changes: their proxy reloads on every write,
  # and a truncate-then-write made the route vanish for a second each time this
  # ran again - which is every start of the worker.
  local tmp; tmp="$(mktemp -p "$dir" .deplo-setup.XXXXXX)"
  side_door_config "$host" "$entry" > "$tmp"
  if cmp -s "$tmp" "$dir/deplo-setup.yml" 2>/dev/null; then rm -f "$tmp"
  else chmod 600 "$tmp"; mv -f "$tmp" "$dir/deplo-setup.yml"; fi
  printf 'http://%s' "$host"
}

# Their proxy, started again while the worker waits. After a rollback its start
# can fail on a port a stranger still holds, and Docker never retries a start that
# failed: once the stranger was gone the side door and every app domain stayed dead.
foreign_proxy_revive() {
  local proxy id
  case "$TAKEOVER" in dokploy) proxy=dokploy-traefik ;; coolify) proxy=coolify-proxy ;; *) return 0 ;; esac
  id="$(docker inspect "$proxy" --format '{{.Id}}' 2>/dev/null || true)"
  [ -n "$id" ] || return 0
  # Only one the cutover found running: a proxy the operator had stopped stays so.
  case " $(state_get foreign_restart || true) " in *" $id:"*":1 "*) ;; *) return 0 ;; esac
  docker inspect "$proxy" --format '{{.State.Running}}' 2>/dev/null | grep -q true && return 0
  docker start "$proxy" >&9 2>&9 || true
}

takeover_side_door_remove() {
  rm -f /etc/dokploy/traefik/dynamic/deplo-setup.yml \
        /data/coolify/proxy/dynamic/deplo-setup.yml 2>/dev/null || true
  docker network disconnect deplo dokploy-traefik >&9 2>&9 || true
  docker network disconnect deplo coolify-proxy >&9 2>&9 || true
}

# Everything the other platform put on this machine, by container name.
foreign_containers() {
  docker ps -a --format '{{.Names}}' 2>/dev/null | grep -E "^$TAKEOVER" || true
}

# The platform's own SWARM services, which is how Dokploy runs its panel and its
# database. Stopping the task container is not stopping them: the swarm puts it
# straight back and takes :3000 with it.
foreign_services() {
  [ "$TAKEOVER" = dokploy ] || return 0
  docker service ls --format '{{.Name}}' 2>/dev/null | grep -E '^dokploy(-postgres)?$' || true
}

# One container answers to a NAME and to an ID, and `sort -u` cannot tell the two
# apart. Everything resolves to its id, so nothing is recorded or acted on twice.
foreign_ids() {
  local c
  # `|| true`: an empty list (a second pass, after the first removed everything)
  # is a `grep` that matched nothing, and under pipefail that read as a failure.
  for c in $(printf '%s\n%s\n' "$(foreign_containers)" "$(foreign_workloads)" | grep -v '^$' | sort -u || true); do
    docker inspect --format '{{.Id}}' "$c" 2>/dev/null || true
  done | sort -u
}

# Stop it for good: `--restart=no` FIRST, or the docker restart below brings the
# whole platform back up underneath Deplo. Its APPS go down with it - they hold
# the ports Deplo's proxy is about to take, and two copies of one app would run.
foreign_stop() {
  local ids svc n c pol saved=""
  ids="$(foreign_ids)"
  # A cutover cut off by a reboot runs again from the top: what it already stopped
  # keeps the record of how it was, or a rollback would leave it down.
  if [ "$(state_get foreign_stopped || true)" != 1 ]; then
    for svc in $(foreign_services); do
      n="$(docker service inspect "$svc" --format '{{.Spec.Mode.Replicated.Replicas}}' 2>/dev/null || true)"
      state_set "foreign_replicas_$svc" "${n:-1}"
    done
    # The policy of EVERYTHING this touches, plus whether it was running: `--restart=no`
    # below hits the ones already down too, and an unrecorded one never gets it back.
    for c in $ids; do
      pol="$(docker inspect "$c" --format '{{or .HostConfig.RestartPolicy.Name "no"}}:{{if .State.Running}}1{{else}}0{{end}}' 2>/dev/null || true)"
      [ -n "$pol" ] && saved="$saved $c:$pol"
    done
    state_set foreign_restart "${saved# }"
    state_set foreign_stopped 1
  fi
  for svc in $(foreign_services); do
    # --detach, or this blocks until the service converges - and a panel whose
    # database is already at zero never will.
    docker service update --detach --replicas 0 "$svc" >&9 2>&9 || true
  done
  [ -n "$ids" ] || return 0
  # shellcheck disable=SC2086
  docker update --restart=no $ids >&9 2>&9 || true
  # shellcheck disable=SC2086
  docker stop $ids >&9 2>&9 || true
}

# The way back: the policy goes back on everything, and only what was up comes up.
# An entry with no third field is the older two-field form, which recorded only
# running containers.
foreign_start() {
  local svc n pair c rest pol run
  for svc in $(foreign_services); do
    n="$(state_get "foreign_replicas_$svc" || true)"
    docker service update --detach --replicas "${n:-1}" "$svc" >&9 2>&9 || true
  done
  for pair in $(state_get foreign_restart || true); do
    c="${pair%%:*}"; rest="${pair#*:}"; pol="${rest%%:*}"; run="${rest#*:}"
    docker update --restart="${pol:-no}" "$c" >&9 2>&9 || true
    [ "$run" = 0 ] || docker start "$c" >&9 2>&9 || true
  done
  state_set foreign_stopped 0
}

# The certificates the domains pointing here already have. Best effort by design:
# Traefik asks Let's Encrypt for anything it does not find, so a store we cannot
# read costs a re-issue, never a broken install.
inherit_acme() {
  local src
  src="$(platform_acme_file "$TAKEOVER")"
  if [ -z "$src" ] || [ ! -s "$src" ]; then
    skip "No certificate store to inherit from $FOREIGN_LABEL"
    return 0
  fi
  local dst="$DEPLO_DIR/acme/acme.json"
  [ -s "$dst" ] && cp "$dst" "$dst.deplo-bak" 2>/dev/null
  # Deplo's resolver is called `letsencrypt`; theirs may not be. One key, renamed,
  # and nothing written unless it really holds certificates.
  if command -v python3 >/dev/null 2>&1 && python3 -c '
import json, sys
src, dst = sys.argv[1], sys.argv[2]
with open(src) as f:
    d = json.load(f)
if not isinstance(d, dict) or not d:
    raise SystemExit(1)
key = "letsencrypt" if "letsencrypt" in d else sorted(d)[0]
body = d[key]
if not isinstance(body, dict) or not body.get("Certificates"):
    raise SystemExit(1)
with open(dst, "w") as f:
    json.dump({"letsencrypt": body}, f)' "$src" "$dst" 2>&9; then
    chmod 600 "$dst"
    ok "Certificates inherited from $FOREIGN_LABEL" "no re-issue needed"
  else
    warn "Could not read $FOREIGN_LABEL's certificate store - Traefik will ask for new ones."
  fi
}

# The pools were written during the install but NOT applied, because containers
# were running (see configure_docker_address_pools). This is the window - and it
# is also what puts Docker's embedded DNS back: measured, `docker swarm leave`
# leaves every network alive across it answering SERVFAIL until the daemon restarts.
restart_docker() {
  spin_start "Restarting Docker"
  # A daemon restart starts every `restart: always` container again, including one
  # the migration deliberately stopped to read its volume. Note them down first and
  # put them back the way they were.
  local was_down; was_down="$(docker ps -aq --filter status=exited --filter status=created 2>/dev/null || true)"
  systemctl restart docker >&9 2>&9 || true
  local i=0
  until docker info >/dev/null 2>&1; do
    i=$((i + 1))
    [ "$i" -ge 30 ] && break
    sleep 1
  done
  local c
  for c in $was_down; do
    docker ps -q --no-trunc | grep -q "^$c" && docker stop "$c" >&9 2>&9 || true
  done
  spin_ok "Docker restarted" "address pools applied, DNS back"
}

# Recompute everything the proxy's published ports decide. Called with the real
# ports at the cutover, and with the temporary ones again if it has to be rolled
# back. The panel is NOT touched: its container, its loopback port and its address
# stay what they were, which is what keeps a browser on it through the cutover.
takeover_apply_ports() { # $1 http, $2 https
  HTTP_PORT="$1"
  HTTPS_PORT="$2"
  # The real 80/443 are public; a rollback to the interim ones goes back to loopback.
  case "$1" in 80) PROXY_BIND="" ;; *) PROXY_BIND="127.0.0.1:" ;; esac
  # The panel's router follows the port: the resolver only once :80 is Deplo's.
  render_traefik_panel_config
  write_traefik_compose
  takeover_up_stacks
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

takeover_up_stacks() {
  docker compose -f "$TRAEFIK_COMPOSE" --env-file "$ENV_FILE" up -d >&9 2>&9 </dev/null || true
  reconnect_proxy_networks
  docker compose -f "$DEPLO_DIR/docker-compose.yml" --env-file "$ENV_FILE" up -d >&9 2>&9 </dev/null || true
}

# Which container is listening on a port, when nothing in `docker ps` shows it -
# a `network_mode: host` container binds the host's port directly.
container_on_port() {
  local pid
  pid="$(ss -ltnpH 2>/dev/null | awk -v p="$1" '$4 ~ "[:.]"p"$" {print $NF}' | sed -n 's/.*pid=\([0-9]*\).*/\1/p' | head -n1)"
  [ -n "$pid" ] || return 1
  sed -n 's#.*/docker-\([0-9a-f]\{12\}\)[0-9a-f]*\.scope.*#\1#p' "/proc/$pid/cgroup" 2>/dev/null | head -n1
}

proxy_running() {
  docker ps --format '{{.Names}}' 2>/dev/null | grep -q '^deplo-traefik$'
}

# Traefik must have 80 and 443, and a workload of the platform being replaced can
# grab one the moment its proxy lets go - a host-network container does exactly
# that. Take the port back, from THEIRS only.
# The one thing a rollback has to name: a port a stranger holds. Read by the
# cutover's reason, which the wizard shows next to Try again.
PORT_STRANGER=""
ensure_proxy_bound() {
  proxy_running && return 0
  local port cid took=0 workloads
  # Read once, and match WITHOUT a pipe: `grep -q` closes the pipe on its first
  # hit, the producer dies of SIGPIPE, and under `pipefail` a real match then
  # reads as no match at all.
  workloads="$(foreign_workloads)"
  for port in 80 443; do
    cid="$(container_on_port "$port" || true)"
    [ -n "$cid" ] || continue
    case "
$workloads
" in
      *"
$cid
"*) ;;
      *)
        PORT_STRANGER="port $port is held by $(docker inspect "$cid" --format '{{.Name}}' 2>/dev/null | tr -d /), which is not ${FOREIGN_LABEL}'s"
        warn "Port $port is held by something that is not ${FOREIGN_LABEL}'s, so Deplo's proxy cannot start."
        continue
        ;;
    esac
    step "Taking :$port back from $(docker inspect "$cid" --format '{{.Name}}' 2>/dev/null | tr -d /)"
    docker update --restart=no "$cid" >&9 2>&9 || true
    docker stop "$cid" >&9 2>&9 || true
    took=1
  done
  [ "$took" = 1 ] && takeover_up_stacks
  proxy_running || warn "Deplo's proxy is not running - the dashboard works, but no app domain will answer."
  return 0
}

takeover_cutover() {
  blank
  phase "Taking over from $FOREIGN_LABEL"

  spin_start "Stopping $FOREIGN_LABEL"
  foreign_stop
  takeover_side_door_remove
  # A swarm takes a moment to give a published port back, and binding 80 while
  # it still holds it is how a cutover fails on a machine that was fine.
  local waited=0
  while [ "$waited" -lt 45 ]; do
    port_in_use 80 || port_in_use 443 || break
    sleep 1
    waited=$((waited + 1))
  done
  spin_ok "$FOREIGN_LABEL and its apps stopped" "nothing of it was removed"

  inherit_acme

  local OLD_HTTP="$HTTP_PORT" OLD_HTTPS="$HTTPS_PORT" why
  spin_start "Moving Traefik onto 80 and 443"
  takeover_apply_ports 80 443
  # A leftover of theirs can win the race for :80 - which is how Traefik ends up
  # dead on a machine whose cutover otherwise worked.
  ensure_proxy_bound
  if wait_for_proxy 30; then
    spin_ok "Ports moved" "Traefik on 80/443, the dashboard behind it"
    state_set takeover "done"
    state_set takeover_http_port "$HTTP_PORT"
    state_set takeover_https_port "$HTTPS_PORT"
    takeover_post "done"
    return 0
  fi
  spin_err "The dashboard did not answer on $PUBLIC_URL after the move"
  if [ -n "$PORT_STRANGER" ]; then
    why="Deplo's proxy could not start: $PORT_STRANGER. Stop that container, then try again."
  else
    why="Traefik took ports 80 and 443 but did not answer for $PANEL_HOST within a minute. Logs on the host: docker logs deplo-traefik"
  fi

  # Back to where this started. Nothing of the other platform was removed, so
  # putting the ports back IS the whole rollback - side door included, or the
  # wizard that offers Try again has no way to be reached.
  warn "Putting the ports back and starting $FOREIGN_LABEL again."
  takeover_apply_ports "$OLD_HTTP" "$OLD_HTTPS"
  foreign_start
  takeover_side_door >/dev/null
  err "The takeover was rolled back. $FOREIGN_LABEL is running again."
  note "Transcript: $UI_LOG"
  takeover_post failed "$why"
  return 1
}

# Everything of the other platform, gone. Runs straight after a cutover that
# worked: the operator confirmed the ports AND this in one typed confirmation.
#
# Every target is found by a POSITIVE signal, never by a name pattern: the wrong
# answer here deletes the apps Deplo has just brought across.
platform_dir() {
  case "$1" in
    dokploy) printf '/etc/dokploy' ;;
    coolify) printf '/data/coolify' ;;
    *) printf '' ;;
  esac
}

# A container is the other platform's when it says so, or when the compose file
# it was started from lives inside the directory this removal is deleting.
foreign_workloads() {
  local dir c wd managed
  dir="$(platform_dir "$TAKEOVER")"
  [ -n "$dir" ] || return 0
  for c in $(docker ps -aq 2>/dev/null); do
    managed="$(docker inspect "$c" --format '{{index .Config.Labels "'"$TAKEOVER"'.managed"}}' 2>/dev/null || true)"
    [ "$managed" = "true" ] && { printf '%s\n' "$c"; continue; }
    wd="$(docker inspect "$c" --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' 2>/dev/null || true)"
    case "$wd" in "$dir"/*) printf '%s\n' "$c" ;; esac
  done
  # Explicit, because `set -o pipefail` reads the loop's last exit status as this
  # function's, and `foreign_workloads | grep -q` then FAILS on a real match.
  return 0
}

# The named volumes those containers actually mount, and the networks they are
# actually on - read off the containers rather than guessed from their names.
# Anything Deplo owns is filtered out even so.
foreign_networks_of() {
  local c
  for c in "$@"; do
    docker inspect "$c" --format '{{range $n, $v := .NetworkSettings.Networks}}{{println $n}}{{end}}' 2>/dev/null || true
  done | grep -vE '^(bridge|host|none|deplo|deplo-.*|.*_deplo.*|$)$' | sort -u || true
}

# The platform's OWN infrastructure, by exact name. Never a pattern: once its
# services are gone nothing is left to read these off, and a name pattern is how
# a removal eats the apps just brought across.
platform_own_volumes() {
  case "$1" in
    dokploy) printf 'dokploy dokploy-postgres dokploy-redis' ;;
    coolify) printf 'coolify-db coolify-redis' ;;
  esac
}

platform_own_networks() {
  case "$1" in
    dokploy) printf 'dokploy-network' ;;
    coolify) printf 'coolify' ;;
  esac
}

# The platform's directory, minus anything a Deplo container still mounts from
# it: Dokploy keeps every file mount under /etc/dokploy/files, and an app that
# came across with such a bind lost it to a wholesale rm - measured, 25 files.
# One kept path per line: a path with a space in it is still one path.
remove_platform_dir() { # $1 dir, $2 paths under it to keep as they are
  local dir="$1" keep="${2:-}" c src
  [ -n "$dir" ] && [ -d "$dir" ] || return 0
  for c in $(docker ps -aq --filter name=deplo- 2>/dev/null); do
    while IFS= read -r src; do
      case "$src" in "$dir"/*) keep="${keep:+$keep$'\n'}$src" ;; esac
    done < <(docker inspect "$c" --format '{{range .Mounts}}{{if eq .Type "bind"}}{{println .Source}}{{end}}{{end}}' 2>/dev/null)
  done
  if [ -z "$keep" ]; then rm -rf "$dir"; return 0; fi
  warn "Kept under $dir: ${keep//$'\n'/, }"
  # Everything else goes, walking down only where a kept path lives.
  local entry k skip
  find "$dir" -mindepth 1 -maxdepth 1 | while IFS= read -r entry; do
    skip=0
    while IFS= read -r k; do
      case "$k" in "$entry"|"$entry"/*) skip=1 ;; esac
    done <<< "$keep"
    if [ "$skip" = 0 ]; then rm -rf "$entry"; else remove_platform_dir_below "$entry"; fi
  done
}
remove_platform_dir_below() {
  local entry k skip child
  find "$1" -mindepth 1 -maxdepth 1 | while IFS= read -r child; do
    skip=0; local exact=0
    while IFS= read -r k; do
      case "$k" in "$child") skip=1; exact=1 ;; "$child"/*) skip=1 ;; esac
    done <<< "$keep"
    if [ "$skip" = 0 ]; then rm -rf "$child"; elif [ "$exact" = 0 ]; then remove_platform_dir_below "$child"; fi
  done
}

# Dokploy's installer adds a timer that looks after its proxy every minute, for good.
foreign_units_remove() {
  local units="dokploy-traefik.timer dokploy-traefik.service" u
  # shellcheck disable=SC2086
  systemctl disable --now $units >&9 2>&9 || true
  for u in $units; do rm -f "/etc/systemd/system/$u"; done
  systemctl daemon-reload >&9 2>&9 || true
}

foreign_remove() {
  blank
  phase "Removing $FOREIGN_LABEL"

  local all nets svcs own_v own_n left_n
  state_set takeover "removing"
  takeover_post "removing"
  all="$(foreign_ids)"

  # Read what they hold BEFORE they are gone; an id no longer exists afterwards.
  # Their VOLUMES are the apps' data and stay: a copy the report got wrong is
  # then still recoverable, and disk is cheaper than a byte lost.
  # shellcheck disable=SC2086
  nets="$(foreign_networks_of $all)"

  if [ -n "$all" ]; then
    step "Removing $(printf '%s\n' "$all" | wc -l | tr -d ' ') container(s) it ran"
    # shellcheck disable=SC2086
    docker rm -f $all >&9 2>&9 || true
  fi

  # Dokploy deploys applications as SWARM SERVICES, which are not containers and
  # survive every `docker rm`. A Dokploy host has a swarm because Dokploy made it
  # one, so everything in it is its.
  if [ "$TAKEOVER" = dokploy ]; then
    foreign_units_remove
    svcs="$(docker service ls --format '{{.Name}}' 2>/dev/null || true)"
    if [ -n "$svcs" ]; then
      step "Removing $(printf '%s\n' "$svcs" | wc -l | tr -d ' ') swarm service(s)"
      # shellcheck disable=SC2086
      docker service rm $svcs >&9 2>&9 || true
    fi
    # The swarm exists because Dokploy made this box a manager. Deplo runs plain
    # compose, and leaving is what takes `ingress` with it.
    # https://docs.dokploy.com/docs/core/uninstall
    step "Leaving the swarm it made"
    docker swarm leave --force >&9 2>&9 || true
    # Its tasks die after the leave, not before it: an image one still holds
    # survives the `rmi` below, and the swarm's own bridge outlives the swarm.
    local i=0
    while [ "$i" -lt 30 ] && [ -n "$(docker ps -aq --filter label=com.docker.swarm.task 2>/dev/null)" ]; do
      sleep 1; i=$((i + 1))
    done
    docker ps -aq --filter label=com.docker.swarm.task 2>/dev/null | xargs -r docker rm -f >&9 2>&9 || true
    docker network rm docker_gwbridge >&9 2>&9 || true
  fi

  own_v="$(platform_own_volumes "$TAKEOVER")"
  own_n="$(platform_own_networks "$TAKEOVER")"
  # shellcheck disable=SC2086
  [ -z "$own_v" ] || docker volume rm -f $own_v >&9 2>&9 || true
  # shellcheck disable=SC2086
  [ -z "$own_n" ] || docker network rm $own_n >&9 2>&9 || true

  # Coolify's installer puts its own key in root's authorized_keys. Removing the
  # platform and leaving that behind leaves a removed panel with root on the box.
  # root's, spelled out: under systemd there is no $HOME, and `set -u` would end
  # the removal right here.
  local keys="${HOME:-/root}/.ssh/authorized_keys"
  if [ "$TAKEOVER" = coolify ] && [ -f "$keys" ]; then
    if sed -i '/[[:space:]]coolify$/d' "$keys" 2>&9; then
      step "Took its SSH key out of authorized_keys"
    fi
  fi

  spin_start "Removing what it left behind"
  if [ -n "$nets" ]; then
    # shellcheck disable=SC2086
    docker network rm $nets >&9 2>&9 || true
  fi
  # Only the platform's OWN images: a workload's image may be the very one Deplo
  # just deployed from, and `docker rmi` on an image in use is a refusal anyway.
  # Their uninstall reaches for `system prune -a --volumes` here; that would take
  # everything the migration just brought across with it.
  # By id: a swarm pulls its image as `repo:tag@sha256:…`, a reference `rmi repo:tag` does not know.
  docker images --format '{{.Repository}}:{{.Tag}} {{.ID}}' 2>/dev/null \
    | awk '/^(ghcr\.io\/)?(coollabsio|dokploy)\//{print $2}' | sort -u | xargs -r docker rmi -f >&9 2>&9 || true
  # Coolify writes every database backup it takes under its own directory, S3 or
  # not, and keeps them there: deleting the directory whole took the one thing a
  # copy gone wrong is recovered from.
  local backups=""
  if [ "$TAKEOVER" = coolify ] && [ -n "$(find /data/coolify/backups -type f 2>/dev/null | head -n1)" ]; then
    backups=/data/coolify/backups
  fi
  remove_platform_dir "$(platform_dir "$TAKEOVER")" "$backups"
  spin_ok "$FOREIGN_LABEL removed" "containers, swarm, images, its directory and networks; its apps' volumes are kept"
  if [ -n "$backups" ]; then
    note "Kept $backups ($(du -sh "$backups" 2>/dev/null | cut -f1)): the database backups $FOREIGN_LABEL took."
    note "Remove it yourself once you no longer need them."
  fi
  # Volumes and networks are read off the containers being removed, so whatever it
  # made for an app it had already deleted is still here. Say so rather than delete
  # by name pattern, which is how a removal eats the apps just brought across.
  left_v="$(docker volume ls -q --filter dangling=true 2>/dev/null | wc -l | tr -d ' ')"
  left_n="$(docker network ls -q --filter dangling=true 2>/dev/null | wc -l | tr -d ' ')"
  if [ "${left_v:-0}" != 0 ] || [ "${left_n:-0}" != 0 ]; then
    note "$left_v unused volume(s) and $left_n unused network(s) are still on this host,"
    note "some of them $FOREIGN_LABEL's. Look before you remove any:"
    note "  docker volume ls -f dangling=true && docker network ls -f dangling=true"
  fi
}

# Backing out. The panel has already started the other platform's services again
# and undone what it created; this takes Deplo off the machine - the agent's
# deployments too (the databases a migration provisioned kept running, five of
# them, on a box handed back to the other panel). By Deplo's own label, and a
# volume only when its name is Deplo's as well: a copy, never the original.
deplo_workloads() { docker ps -aq --filter label=deplo.project 2>/dev/null || true; }
# The copies. An app that arrived stopped has no container to read its volumes off,
# so they are found by Deplo's own namespace (`deplo-`, which an app may not pin a
# name in) minus what any container still mounts - the panel's are all still here.
deplo_orphan_volumes() {
  local mounted
  mounted="$(docker ps -aq 2>/dev/null | xargs -r docker inspect --format '{{range .Mounts}}{{if eq .Type "volume"}}{{println .Name}}{{end}}{{end}}' 2>/dev/null | sort -u)"
  docker volume ls -q 2>/dev/null | grep -E '^deplo-' | grep -vxF -f <(printf '%s\n' "$mounted") || true
}
takeover_uninstall() {
  note "Taking Deplo back off this machine - $FOREIGN_LABEL keeps everything."
  local ours vols nets
  ours="$(deplo_workloads)"
  if [ -n "$ours" ]; then
    step "Removing $(printf '%s\n' "$ours" | wc -l | tr -d ' ') container(s) Deplo deployed here"
    # -v: the anonymous volumes an image declares (mongo's configdb) go with them.
    # shellcheck disable=SC2086
    docker rm -fv $ours >&9 2>&9 || true
  fi
  docker compose -f "$DEPLO_DIR/docker-compose.yml" --env-file "$ENV_FILE" down -v >&9 2>&9 || true
  docker compose -f "$TRAEFIK_COMPOSE" --env-file "$ENV_FILE" down >&9 2>&9 || true
  docker network rm deplo >&9 2>&9 || true
  # After Traefik is down: it sits on every Environment network, and a `network rm`
  # before that failed on its endpoint and left the network behind.
  vols="$(deplo_orphan_volumes)"
  nets="$(docker network ls --format '{{.Name}}' 2>/dev/null | grep -E '^deplo-(env|team|preview)-' || true)"
  if [ -n "$vols" ]; then
    step "Removing $(printf '%s\n' "$vols" | wc -l | tr -d ' ') volume(s) it copied"
    # shellcheck disable=SC2086
    docker volume rm -f $vols >&9 2>&9 || true
  fi
  # shellcheck disable=SC2086
  [ -z "$nets" ] || docker network rm $nets >&9 2>&9 || true
  if [ -x /usr/local/bin/deplo-agent ]; then
    systemctl disable --now deplo-agent >&9 2>&9 || true
    rm -f /usr/local/bin/deplo-agent /etc/systemd/system/deplo-agent.service
    rm -rf /var/lib/deplo-agent /etc/systemd/system/deplo-agent.service.d
    systemctl daemon-reload >&9 2>&9 || true
  fi
  rm -f /usr/local/bin/deplo
  foreign_start
  takeover_unit_remove
  rm -rf "$DEPLO_DIR"
  blank
  ok "Deplo is gone. $FOREIGN_LABEL is running again."
  note "Transcript: $UI_LOG"
}

# The ports moved, so the other platform comes off the disk now, and Docker is
# restarted: for the address pools, and for its DNS (see restart_docker). Landing
# on the dashboard has to mean the machine is Deplo's and nothing else.
takeover_after_cutover() {
  foreign_remove
  restart_docker
  takeover_up_stacks
  ensure_proxy_bound
  traefik_reconnect_docker
  spin_start "Waiting for the dashboard"
  if wait_for_proxy 60; then
    spin_ok "Deplo answers on $PUBLIC_URL"
  else
    spin_warn "The dashboard is not answering on $PUBLIC_URL yet" "docker logs deplo-traefik"
  fi
  state_set takeover "removed"
  takeover_post "removed"
  takeover_unit_remove
  blank
  printf ' %bNext%b\n' "$C_B" "$C_OFF"
  printf '   1  Open %b%s%b - the machine is Deplo'"'"'s now.\n' "$C_ACC" "$PUBLIC_URL" "$C_OFF"
  printf '   2  Deploy your apps and check them.\n\n'
  return 0
}

# After a daemon restart Traefik can come up before its socket proxy answers by
# name, and its docker provider gives up for good after a minute of that: every
# app then answered 404 while its labels were right. Once the proxy answers,
# Traefik is started again so the provider connects (measured, Traefik v3.7).
traefik_reconnect_docker() {
  local i=0
  until docker exec deplo-traefik wget -qO- --timeout=3 http://deplo-socket-proxy:2375/_ping >/dev/null 2>&1; do
    i=$((i + 1)); [ "$i" -ge 30 ] && break
    sleep 2
  done
  docker restart deplo-traefik >&9 2>&9 || true
}

# The worker's whole life: ask the dashboard until it says so, then act. A cutover
# that rolled back is reported and waited on again - Try again is `ready` once more.
takeover_watch() {
  local body state mute=0 tick=0
  spin_start "Waiting for the dashboard to ask for the machine"
  while :; do
    body="$(takeover_get)"
    state="$(takeover_field "$body" state)"
    case "$state" in
      ready)
        spin_kill
        if takeover_cutover; then
          takeover_after_cutover
          closing_notes
          return 0
        fi
        spin_start "Waiting for the dashboard to ask again"
        ;;
      cancelled)
        spin_kill
        blank
        warn "The migration was cancelled from the dashboard."
        takeover_side_door_remove
        takeover_uninstall
        return 0
        ;;
      done | removing)
        spin_kill
        takeover_after_cutover
        closing_notes
        return 0
        ;;
      removed)
        spin_kill
        ok "The takeover is already finished"
        takeover_unit_remove
        return 0
        ;;
    esac
    # The side door rides the other panel's proxy, and that panel recreates its
    # proxy on its own (measured: minutes after a rollback). Put the route and
    # the network back while waiting, or Try again has no page to be pressed on.
    if [ "$((tick % 30))" = 0 ]; then foreign_proxy_revive; takeover_side_door >/dev/null; fi
    # An EMPTY answer is the panel not talking at all, which has to be said once
    # rather than left as a log that never moves.
    if [ -z "$body" ]; then
      mute=$((mute + TAKEOVER_POLL_S))
      if [ "$mute" -eq 90 ]; then
        warn "The dashboard is not answering on $AGENT_BOOTSTRAP_URL."
        note "Its logs: docker compose -f $DEPLO_DIR/docker-compose.yml logs deplo"
      fi
    else
      mute=0
    fi
    tick=$((tick + TAKEOVER_POLL_S))
    sleep "$TAKEOVER_POLL_S"
  done
}

# What a person is told, once, and then the terminal is theirs again.
takeover_next() {
  local door="$1"
  blank
  printf ' %bNext%b\n' "$C_B" "$C_OFF"
  case "$door" in
    http://*)
      printf '   1  Open %b%s%b and %s.\n' "$C_ACC" "$(first_url "$door")" "$C_OFF" "$(first_action)"
      printf '      No SSH needed - it goes in through %s'"'"'s own proxy on port 80.\n' "$FOREIGN_LABEL"
      ;;
    *)
      printf '   1  From your own machine:  %bssh -L %s:localhost:%s root@%s%b\n' "$C_ACC" "$PANEL_PORT" "$PANEL_PORT" "$SERVER_IP" "$C_OFF"
      printf '      Then open %b%s%b and %s.\n' "$C_ACC" "$(first_url "http://localhost:$PANEL_PORT")" "$C_OFF" "$(first_action)"
      ;;
  esac
  printf '   2  Bring your projects over from %s, or start clean.\n' "$FOREIGN_LABEL"
  printf '      The dashboard takes the machine when you say so, and opens by itself after.\n\n'
  note "This window can be closed. deplo-takeover.service does the rest on this host:"
  note "  journalctl -u deplo-takeover -f"
  case "$door" in http://*) note "Over SSH instead: ssh -L $PANEL_PORT:localhost:$PANEL_PORT root@$SERVER_IP" ;; esac
}
