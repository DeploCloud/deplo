# Hosting profile (DEP-287): customers' container users stay apart from the host's, and no
# process in a container gains privileges. Set by --hosting or DEPLO_HOSTING=1.
# https://deplo.build/docs/hosting-providers/server-security

# How many user ids this machine has. An unprivileged LXC container maps 65536: too few for a
# second range of 65536 that also holds the nobody user (65534) images run as.
userns_ids_available() {
  awk '{ n += $3 } END { print n + 0 }' /proc/self/uid_map 2>/dev/null || echo 0
}

userns_range_too_small() {
  local have
  have="$(userns_ids_available)"
  [ "${have:-0}" -lt 165536 ]
}

# A remap the daemon already runs (an operator's range that fits an LXC, say) keeps users apart.
userns_remap_active() {
  docker info --format '{{.SecurityOptions}}' 2>/dev/null | grep -q 'name=userns'
}

# Whether every resolver a container would be handed is this machine itself (WSL, a local dnsmasq):
# the host guard refuses containers there, so a build would find no DNS. Docker drops loopback ones itself.
resolvers_only_on_host() {
  local own ns found=1
  own=" $(ip -o addr show 2>/dev/null | awk '{ sub(/\/.*/, "", $4); printf "%s ", $4 }' || true)"
  for ns in $(awk '/^nameserver/ { print $2 }' /etc/resolv.conf 2>/dev/null || true); do
    case "$ns" in 127.* | ::1) continue ;; esac
    case "$own" in *" $ns "*) found=0 ;; *) return 1 ;; esac
  done
  return "$found"
}

# Writes no-new-privileges into daemon.json, keeping the rest, and userns-remap when $1 = yes
# ($1 = keep: a remap already runs; no: none). Public resolvers too, when the only ones are the host's.
configure_docker_hosting() {
  local remap="$1" CFG=/etc/docker/daemon.json TMP RUNNING dns=no
  local said="Docker keeps customers' containers apart" how="own user ids, no new privileges"
  [ "$remap" != no ] || { said="No process in a container gains privileges"; how=""; }
  ! resolvers_only_on_host || dns=yes
  TMP="$(mktemp)"
  if [ ! -f "$CFG" ]; then
    echo '{}' > "$TMP.in"
  else
    cp "$CFG" "$TMP.in"
  fi
  if command -v python3 >/dev/null 2>&1; then
    python3 -c 'import json,sys
src, remap = sys.argv[1], sys.argv[2] == "yes"
with open(src) as f: d = json.load(f)
d["no-new-privileges"] = True
if remap: d["userns-remap"] = d.get("userns-remap") or "default"
if sys.argv[3] == "yes": d["dns"] = d.get("dns") or ["1.1.1.1", "8.8.8.8"]
sys.stdout.write(json.dumps(d, indent=2) + "\n")' "$TMP.in" "$remap" "$dns" > "$TMP" 2>/dev/null || {
      err "Could not parse $CFG as JSON, leaving it untouched."; rm -f "$TMP" "$TMP.in"; return 1; }
  elif command -v jq >/dev/null 2>&1; then
    jq --arg r "$remap" --arg n "$dns" '.["no-new-privileges"] = true
      | if $r == "yes" then .["userns-remap"] = (.["userns-remap"] // "default") else . end
      | if $n == "yes" then .dns = (.dns // ["1.1.1.1", "8.8.8.8"]) else . end' \
      "$TMP.in" > "$TMP" 2>/dev/null || {
      err "Could not parse $CFG as JSON, leaving it untouched."; rm -f "$TMP" "$TMP.in"; return 1; }
  else
    err "Neither python3 nor jq is available to write $CFG safely."; rm -f "$TMP" "$TMP.in"; return 1
  fi
  rm -f "$TMP.in"
  if cmp -s "$TMP" "$CFG" 2>/dev/null; then
    rm -f "$TMP"; ok "$said" "$how"; return 0
  fi
  if command -v dockerd >/dev/null 2>&1 \
     && ! dockerd --validate --config-file="$TMP" >&9 2>&9; then
    err "The hosting Docker settings failed validation, leaving $CFG untouched."
    rm -f "$TMP"; return 1
  fi
  RUNNING="$(docker ps -q 2>/dev/null | wc -l | tr -d ' ' || true)"
  [ -f "$CFG" ] && cp "$CFG" "$CFG.deplo-bak"
  mkdir -p /etc/docker
  install -m 0644 "$TMP" "$CFG"
  rm -f "$TMP"
  [ "$dns" = no ] || note "This server is its own DNS resolver, so containers use public ones: \"dns\" in $CFG changes them."
  # A remap gives Docker a fresh store: what runs now would vanish from view, so never under a workload.
  if [ "${RUNNING:-0}" -gt 0 ]; then
    err "Docker is running $RUNNING container(s), so it was NOT restarted."
    err "Apply the hosting settings in a maintenance window: systemctl restart docker"
    return 0
  fi
  systemctl restart docker >&9 2>&9 || true
  local i=0
  until docker info >/dev/null 2>&1; do
    i=$((i + 1)); [ "$i" -ge 20 ] && break
    sleep 1
  done
  if docker info >/dev/null 2>&1; then
    ok "$said" "$how"
  else
    err "Docker did not come back with the hosting settings - rolling back."
    if [ -f "$CFG.deplo-bak" ]; then mv "$CFG.deplo-bak" "$CFG"; else rm -f "$CFG"; fi
    systemctl restart docker >&9 2>&9 || true
    return 1
  fi
}

# $1 = stop: refuse a host that cannot hold a remap (the panel installer); otherwise warn (a server
# agent: the panel decides whether to accept it).
apply_hosting_docker() {
  local on_small="$1" remap=yes containers
  if userns_remap_active; then
    remap=keep
  elif [ "${NO_USERNS_REMAP:-0}" = 1 ]; then
    remap=no
    warn "Installing without separate user ids (--no-userns-remap)."
    note "Customers' containers share user ids with each other on this server."
  elif userns_range_too_small; then
    if [ "$on_small" = stop ]; then
      err "This server cannot keep customers' container users apart."
      note "It has only $(userns_ids_available) user ids (an unprivileged LXC container has 65536)."
      note "Use a virtual machine or a privileged container, or re-run with --no-userns-remap to accept it."
      exit 1
    fi
    remap=no
    warn "This server cannot keep customers' container users apart ($(userns_ids_available) user ids)."
    note "Deplo refuses it until staff accept that when they add the server."
  elif ! containers="$(docker ps -aq 2>/dev/null)"; then
    # It may hold containers nobody can count now, and a remap would hide them.
    remap=no
    warn "Docker is not answering, so it does not get separate user ids."
  elif [ "$on_small" = warn ] && [ -n "$containers" ]; then
    # A remap gives Docker a fresh store: these containers and their volumes would vanish from it.
    remap=no
    warn "Docker already has containers, so it does not get separate user ids."
  fi
  configure_docker_hosting "$remap" || {
    err "The hosting Docker settings were not applied."
    exit 1
  }
}

# The proxy's blocks in a hosting install; $1 is the folder next to its compose file.
hosting_traefik_blocks() {
  local dir="$1"
  mkdir -p "$dir/access-log"
  TRAEFIK_ACCESS_LOG="$(printf '%s\n' \
    '      - --accesslog=true' \
    '      - --accesslog.format=json' \
    '      - --accesslog.filepath=/var/log/deplo-access/access.log' \
    '      - --accesslog.fields.defaultmode=drop' \
    '      - --accesslog.fields.headers.defaultmode=drop' \
    '      - --accesslog.fields.names.StartUTC=keep' \
    '      - --accesslog.fields.names.RequestHost=keep' \
    '      - --accesslog.fields.names.RequestMethod=keep' \
    '      - --accesslog.fields.names.RequestPath=keep' \
    '      - --accesslog.fields.names.DownstreamStatus=keep' \
    '      - --accesslog.fields.names.ClientHost=keep' \
    '      - --accesslog.fields.names.DownstreamContentSize=keep' \
    '      - --accesslog.fields.names.Duration=keep' \
    '      - --accesslog.fields.names.RouterName=keep' \
    '      - --accesslog.fields.names.ServiceName=keep')"
  TRAEFIK_ACCESS_LOG_MOUNT="      - $dir/access-log:/var/log/deplo-access"
  # Both read root-only files of the host: the socket, and the certificates.
  TRAEFIK_USERNS='    userns_mode: "host"'
}
