# ==============================================================================
# 4. systemd unit
# ==============================================================================
# The agent runs in bootstrap mode: it calls home with the token, gets its cert
# signed, persists the materials under $AGENT_DATA, and then serves gRPC. On a
# restart it finds its materials and skips bootstrap. The token + fingerprint are
# only needed for the FIRST run, so they are handed over here and the agent
# clears them from its record once provisioned.
#
# The token travels in an EnvironmentFile, never on ExecStart. A process's argv
# is world-readable on Linux (`/proc/<pid>/cmdline`, i.e. plain `ps aux`), so a
# `--bootstrap-token` flag would leave the credential legible to every local
# user for as long as the agent runs, and self-update `syscall.Exec`s with the
# SAME argv, so it would outlive every upgrade. `Environment=` in the unit is no
# better: `systemctl show` prints it to unprivileged callers. A 0600 file read by
# systemd leaks through neither, and `/proc/<pid>/environ` is owner-only.
# ------------------------------------------------------------------------------
# A local DNS cache (CoreDNS) so container lookups are answered from cache instead
# of hammering the upstream resolvers on every name. see
# https://deplo.build/docs/reference/server-requirements#dns-cache
# Only where we can own /etc/resolv.conf as a plain file: on a systemd-resolved or
# resolvconf host the file Docker reads is a loopback stub it discards for
# containers (they fall back to 8.8.8.8 and bypass the cache), so there we skip.
# ------------------------------------------------------------------------------
dns_cache_ownable() {
  [ ! -L /etc/resolv.conf ] \
    && ! systemctl is-active --quiet systemd-resolved 2>/dev/null \
    && [ ! -d /etc/resolvconf/resolv.conf.d ]
}

configure_dns_cache() {
  local image="coredns/coredns:1.15.0"
  local iface="deplo-dns0" ip="10.201.0.1"
  local ifup="/usr/local/sbin/deplo-dns-iface"
  local unit="/etc/systemd/system/deplo-dns-iface.service"
  local dir="$AGENT_DATA/dns-cache"

  [ "$IMPORT_ONLY" = "1" ] && { skip "Migration source: leaving its DNS untouched"; return 0; }
  command -v docker >/dev/null 2>&1 || { skip "No Docker: skipping the DNS cache"; return 0; }
  if [ "$IPV6_ONLY" = true ]; then
    note "DNS cache skipped on this IPv6-only host (its resolvers run through NAT64)."
    return 0
  fi
  if ! dns_cache_ownable; then
    note "DNS cache skipped: /etc/resolv.conf here is managed (systemd-resolved/resolvconf)."
    return 0
  fi

  # Forward to the resolvers the host uses now - read from the pre-cache backup on
  # a re-run so we never forward the cache to itself.
  local src=/etc/resolv.conf up
  [ -e /etc/resolv.conf.deplo-bak ] && src=/etc/resolv.conf.deplo-bak
  # Only loopback resolvers there: grep finds nothing, and that must not end the install.
  up="$(awk '/^nameserver/{print $2}' "$src" 2>/dev/null \
        | { grep -vE '^(10\.201\.0\.1|127\.|::1)' || true; } | tr '\n' ' ')"
  [ -n "$up" ] || up="1.1.1.1 8.8.8.8"

  spin_start "Starting a local DNS cache"

  # A dedicated non-loopback address, up before Docker so the cache can bind it.
  cat > "$ifup" <<SH
#!/bin/sh
ip link show $iface >/dev/null 2>&1 || ip link add $iface type dummy
ip addr show $iface 2>/dev/null | grep -q '$ip/24' || ip addr add $ip/24 dev $iface
ip link set $iface up
SH
  chmod 0755 "$ifup"
  cat > "$unit" <<UNIT
[Unit]
Description=Deplo DNS cache address ($ip)
Before=docker.service
Wants=network-pre.target
After=network-pre.target

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=$ifup
ExecStop=/sbin/ip link del $iface

[Install]
WantedBy=multi-user.target
UNIT
  systemctl daemon-reload >&9 2>&9 || true
  systemctl enable --now deplo-dns-iface >&9 2>&9 || sh "$ifup" >&9 2>&9 || true

  mkdir -p "$dir"
  cat > "$dir/Corefile" <<CORE
.:53 {
    cache {
        success 10000
        denial 2000
    }
    forward . $up
    loop
    errors
}
CORE
  # CoreDNS runs as a non-root user: readable whatever the host's umask.
  chmod 644 "$dir/Corefile"
  cat > "$dir/docker-compose.yml" <<YAML
services:
  coredns:
    image: $image
    container_name: deplo-dns-cache
    restart: unless-stopped
    command: ["-conf", "/etc/coredns/Corefile"]
    logging:
      driver: local
      options:
        max-size: 10m
        max-file: "3"
    volumes:
      - $dir/Corefile:/etc/coredns/Corefile:ro
    ports:
      - "$ip:53:53/udp"
      - "$ip:53:53/tcp"
YAML
  if ! { docker compose -f "$dir/docker-compose.yml" up -d >&9 2>&9 </dev/null \
      || docker-compose -f "$dir/docker-compose.yml" up -d >&9 2>&9 </dev/null; }; then
    spin_err "DNS cache did not start - DNS left as it was"
    return 0
  fi

  # Point the host at the cache, keeping the pre-cache file as .deplo-bak (uninstall
  # restores it). Verify, and on failure put the resolvers straight back.
  [ -e /etc/resolv.conf.deplo-bak ] || cp -P /etc/resolv.conf /etc/resolv.conf.deplo-bak
  printf 'nameserver %s\n' "$ip" > /etc/resolv.conf
  local i=0 served=false
  while [ "$i" -lt 5 ]; do
    if getent hosts ghcr.io >/dev/null 2>&1 || getent hosts github.com >/dev/null 2>&1; then
      served=true; break
    fi
    i=$((i + 1)); sleep 1
  done
  if [ "$served" = true ]; then
    # Added once the cache answered alone: the host still resolves while it restarts.
    printf 'nameserver %s\n' "${up%% *}" >> /etc/resolv.conf
    spin_ok "Local DNS cache serving" "deplo-dns-cache on $ip"
  else
    rm -f /etc/resolv.conf
    mv /etc/resolv.conf.deplo-bak /etc/resolv.conf 2>/dev/null \
      || printf 'nameserver %s\n' "${up%% *}" > /etc/resolv.conf
    docker rm -f deplo-dns-cache >&9 2>&9 || true
    systemctl disable --now deplo-dns-iface >&9 2>&9 || true
    ip link del "$iface" >&9 2>&9 || true
    spin_err "DNS cache did not resolve - rolled back to the previous resolvers"
  fi
}

phase "DNS cache"

configure_dns_cache

phase "Service"

# mkdir here and not only in the Traefik block above: that one is skipped on a
# storage-only host, and the agent itself does not create --agent-dir until it
# runs. Restrict the file BEFORE the token is written into it, so there is no
# window where it exists world-readable.
BOOTSTRAP_ENV="$AGENT_DATA/bootstrap.env"
mkdir -p "$AGENT_DATA"
chmod 700 "$AGENT_DATA"
trace_off                        # the token again, on its way to disk
: > "$BOOTSTRAP_ENV"
chmod 600 "$BOOTSTRAP_ENV"
cat > "$BOOTSTRAP_ENV" <<EOF
DEPLO_BOOTSTRAP_URL=$URL
DEPLO_BOOTSTRAP_TOKEN=$TOKEN
DEPLO_BOOTSTRAP_FINGERPRINT=$FINGERPRINT
EOF
trace_on
# On a STORAGE-ONLY host neither Docker line may appear. `SupplementaryGroups`
# names a group that does not exist there, and systemd refuses to spawn the
# process at all (status=216/GROUP) rather than warning, which, under `set -e`,
# aborts this script on its very last command and leaves the host with an agent
# that never runs.
if [ "$STORAGE_ONLY" = "1" ]; then
  UNIT_AFTER="network-online.target"
  DOCKER_UNIT_LINES=""
else
  UNIT_AFTER="network-online.target docker.service"
  DOCKER_UNIT_LINES="# The agent needs the Docker socket to build + run stacks.
SupplementaryGroups=docker"
fi
# No listen address: the agent links out to its panel and opens no port (ADR-0040).
write_agent_unit() {
  cat > "$UNIT" <<EOF
[Unit]
Description=Deplo server agent
After=$UNIT_AFTER
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
Type=simple
# The \`-\` prefix: once host cleanup has cleared the data dir, a restart of a
# not-yet-removed unit must still start rather than fail on the missing file
# (a provisioned agent skips bootstrap and needs none of these anyway).
EnvironmentFile=-$BOOTSTRAP_ENV
ExecStart=$AGENT_BIN \\
  --data-dir / \\
  --agent-dir $AGENT_DATA
# Any exit starts it again: a stop systemd takes as clean once left every server without its agent (ADR-0043).
Restart=always
RestartSec=1
$DOCKER_UNIT_LINES

[Install]
WantedBy=multi-user.target
EOF
  chmod 600 "$UNIT"
}
write_agent_unit
ok "systemd unit written" "$UNIT"

# The backup store the agent owns. Created here rather than lazily so a
# storage-only box shows the right permissions from the first minute, and so a
# full disk is visible before the first backup rather than during it.
if [ "$IMPORT_ONLY" = "1" ]; then
  skip "Migration source: skipping the backup store (nothing is stored here)"
else
  mkdir -p /data/backups
  chmod 700 /data/backups
  ok "Backup store ready" "/data/backups"
fi

# A service an earlier run left up keeps the binary it started from (c46): it is restarted onto the one installed.
agent_pid() { systemctl show -p MainPID --value deplo-agent 2>/dev/null || true; }
sha_of() { sha256sum "$1" 2>/dev/null | awk '{print $1}'; }
run_installed_agent() {
  local pid
  pid="$(agent_pid)"
  if [ -n "$pid" ] && [ "$pid" != 0 ] && [ "$(sha_of "${PROC_ROOT:-/proc}/$pid/exe")" != "$(sha_of "$AGENT_BIN")" ]; then
    systemctl restart deplo-agent >&9 2>&9 || true
  fi
}
# The version the service runs: the one installed, or a newer one Deplo updated it to meanwhile.
agent_version_label() {
  local pid
  pid="$(agent_pid)"
  if [ -n "$pid" ] && [ "$pid" != 0 ] &&
    [ "$(sha_of "${PROC_ROOT:-/proc}/$pid/exe")" != "$AGENT_SHA256" ]; then
    printf 'updated by Deplo since v%s' "$AGENT_VERSION"
  else
    printf 'v%s' "$AGENT_VERSION"
  fi
}

spin_run "Starting the agent" systemctl daemon-reload
run_installed_agent
systemctl enable --now deplo-agent >&9 2>&9

# Provisioning is the agent's own round trip to the control plane, and its result
# is a signed certificate on disk. Waiting for that file turns "watch the
# dashboard and hope" into an answer this script can give before it exits.
PROVISIONED=false
spin_start "Waiting for the agent to provision itself against $URL"
i=0
while [ "$i" -lt 45 ]; do
  if [ -s "$AGENT_DATA/agent.crt" ]; then PROVISIONED=true; break; fi
  systemctl is-active --quiet deplo-agent || break
  i=$((i + 1)); sleep 2
done
if [ "$PROVISIONED" = true ]; then
  spin_ok "Agent provisioned" "certificate signed by $URL"
else
  spin_warn "The agent has not provisioned yet"
fi
