# ==== Deplo IPv6 =============================================================
# Shared by install.sh and install-agent.sh.
# An IPv6-only host needs three things set up, or nothing works: Docker's
# networks get no way out, ghcr.io and github.com have no IPv6 address (a public
# NAT64 carries them), and an app that dials IPv4 first needs an IPv4 to dial.
# https://deplo.build/docs/reference/installers#install-deplo

# The address the kernel answers the internet from, per kind. Only a routable
# IPv6 (2000::/3) counts: a private or link-local one reaches nobody, and
# 192.0.0.0/24 is deplo-clat's own, not one the internet can reach.
host_ipv4() {
  ip -4 route get 1.1.1.1 2>/dev/null \
    | awk '{for (i = 1; i < NF; i++) if ($i == "src") { if ($(i + 1) !~ /^192\.0\.0\./) print $(i + 1); exit }}' || true
}

host_ipv6() {
  local a
  a="$(ip -6 route get 2606:4700:4700::1111 2>/dev/null \
    | awk '{for (i = 1; i < NF; i++) if ($i == "src") { print $(i + 1); exit }}' || true)"
  case "$a" in
    [23][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]:*) printf '%s' "$a" | tr 'A-F' 'a-f' ;;
  esac
}

# --ipv4 / --ipv6 (or DEPLO_IP_FAMILY) choose; otherwise IPv4 whenever the host
# has one. Sets IP_FAMILY, HOST_V4, HOST_V6 and IPV6_ONLY; fails only when the
# kind asked for is not on this host.
resolve_ip_family() {
  HOST_V4="$(host_ipv4)"
  HOST_V6="$(host_ipv6)"
  IPV6_ONLY=false
  [ -z "$HOST_V4" ] && [ -n "$HOST_V6" ] && IPV6_ONLY=true
  case "${IP_FAMILY:-auto}" in
    ipv4) [ -n "$HOST_V4" ] ;;
    ipv6) [ -n "$HOST_V6" ] ;;
    *)
      IP_FAMILY=ipv4
      [ "$IPV6_ONLY" = true ] && IP_FAMILY=ipv6
      return 0
      ;;
  esac
}

# Public DNS64 resolvers, each in front of a NAT64 gateway: they answer an
# IPv4-only name with an IPv6 address the gateway forwards. Three operators.
NAT64_DNS="${DEPLO_NAT64_DNS:-2a00:1098:2b::1 2a01:4f8:c2c:123f::1 2001:67c:2960::64}"
NAT64_FILES="/etc/systemd/resolved.conf.d/deplo-nat64.conf /etc/resolvconf/resolv.conf.d/head /etc/resolvconf.conf /etc/resolv.conf"

reaches_over_ipv6() {
  local code
  code="$(curl -6 -sS -o /dev/null -w '%{http_code}' --max-time 8 "$1" </dev/null 2>&9 || true)"
  case "${code:-000}" in "" | 000) return 1 ;; *) return 0 ;; esac
}

nat64_lines() { local ns; for ns in $NAT64_DNS; do printf 'nameserver %s\n' "$ns"; done; }

# Wherever this host's DNS setup reads its resolvers from, so a reboot keeps them.
write_nat64_dns() {
  local f
  for f in $NAT64_FILES; do
    [ -e "$f" ] && [ ! -e "$f.deplo-bak" ] && cp -P "$f" "$f.deplo-bak"
  done
  # resolved only counts when /etc/resolv.conf sends lookups to it; a static file bypasses it.
  if systemctl is-active --quiet systemd-resolved 2>/dev/null \
    && case "$(readlink -f /etc/resolv.conf)" in /run/systemd/resolve/*) true ;; *) false ;; esac; then
    mkdir -p /etc/systemd/resolved.conf.d
    printf '[Resolve]\nDNS=%s\nDomains=~.\n' "$NAT64_DNS" >/etc/systemd/resolved.conf.d/deplo-nat64.conf
    systemctl restart systemd-resolved >&9 2>&9
  elif [ -d /etc/resolvconf/resolv.conf.d ] && command -v resolvconf >/dev/null 2>&1; then
    nat64_lines >/etc/resolvconf/resolv.conf.d/head
    resolvconf -u >&9 2>&9
  elif [ -f /etc/resolvconf.conf ] && command -v resolvconf >/dev/null 2>&1; then
    # openresolv: prepended, so they are the three a resolver reads first.
    { grep -v '^name_servers=' /etc/resolvconf.conf || true
      printf 'name_servers="%s"\n' "$NAT64_DNS"; } >/etc/resolvconf.conf.deplo-tmp
    mv /etc/resolvconf.conf.deplo-tmp /etc/resolvconf.conf
    resolvconf -u >&9 2>&9
  else
    rm -f /etc/resolv.conf
    nat64_lines >/etc/resolv.conf
  fi
}

undo_nat64_dns() {
  local f
  rm -f /etc/systemd/resolved.conf.d/deplo-nat64.conf
  for f in $NAT64_FILES; do
    [ -e "$f.deplo-bak" ] || [ -L "$f.deplo-bak" ] || continue
    rm -f "$f"; mv "$f.deplo-bak" "$f"
  done
  if systemctl is-active --quiet systemd-resolved 2>/dev/null; then
    systemctl restart systemd-resolved >&9 2>&9 || true
  elif command -v resolvconf >/dev/null 2>&1; then
    resolvconf -u >&9 2>&9 || true
  fi
}

# Nothing changes on a host whose own network already translates (its provider runs NAT64).
ensure_nat64() {
  [ "$IPV6_ONLY" = true ] || return 0
  if reaches_over_ipv6 https://ghcr.io/v2/ && reaches_over_ipv6 https://github.com; then
    ok "IPv4-only sites reachable over IPv6" "this network translates them"
    return 0
  fi
  spin_start "Routing IPv4-only sites through public NAT64"
  write_nat64_dns || true
  local i=0
  until reaches_over_ipv6 https://ghcr.io/v2/ && reaches_over_ipv6 https://github.com; do
    i=$((i + 1))
    if [ "$i" -ge 4 ]; then
      undo_nat64_dns
      spin_err "ghcr.io and github.com have no IPv6 address, and no NAT64 answered"
      note "Set DEPLO_NAT64_DNS to your provider's DNS64 resolvers and re-run."
      return 1
    fi
    sleep 2
  done
  spin_ok "IPv4-only sites reachable through NAT64" "ghcr.io, github.com"
}

# Containers that are not Deplo's own: a daemon restart must never bounce them.
foreign_running() {
  docker ps --format '{{.Label "com.docker.compose.project"}}' 2>/dev/null \
    | grep -cvE '^(deplo|traefik)$' || true
}

# Forwarding, which IPv6 networks turn on, makes the kernel drop router adverts:
# a host whose default route comes from them would lose it, and go dark. 2 keeps them.
IPV6_CONF="${IPV6_CONF:-/proc/sys/net/ipv6/conf}"
SYSCTL_DIR="${SYSCTL_DIR:-/etc/sysctl.d}"
keep_ra_route() {
  local dev
  dev="$(ip -6 route get 2606:4700:4700::1111 2>/dev/null \
    | awk '{for (i = 1; i < NF; i++) if ($i == "dev") { print $(i + 1); exit }}' || true)"
  [ -n "$dev" ] && [ "$(cat "$IPV6_CONF/$dev/accept_ra" 2>/dev/null)" = 1 ] || return 0
  { echo 2 >"$IPV6_CONF/$dev/accept_ra"; } 2>&9 || true
  mkdir -p "$SYSCTL_DIR"
  printf 'net/ipv6/conf/%s/accept_ra = 2\n' "$dev" >"$SYSCTL_DIR/60-deplo-ipv6-ra.conf"
  ok "Router adverts kept on $dev" "its IPv6 route survives forwarding"
}

# Docker gives a network IPv6 only when asked. Every network gets a /64 from a
# private /48, sent out through the host the same way IPv4 is.
# The route is kept on an IPv4 install too: any IPv6 network turns forwarding on.
configure_docker_ipv6() {
  keep_ra_route
  [ "$IP_FAMILY" = ipv6 ] || return 0
  local cfg=/etc/docker/daemon.json tmp major ula running
  if [ -f "$cfg" ] && grep -q '"com.docker.network.enable_ipv6"' "$cfg" 2>/dev/null; then
    ok "Docker networks already get IPv6"
    return 0
  fi
  major="$(docker version --format '{{.Server.Version}}' 2>/dev/null | cut -d. -f1 || true)"
  if [ "${major:-0}" -lt 27 ] 2>/dev/null; then
    err "Docker ${major:-?} cannot give every network IPv6 - 27 or newer can. Update Docker and re-run."
    return 0
  fi
  if ! command -v python3 >/dev/null 2>&1; then
    err "python3 is needed to add IPv6 to $cfg safely, NOT touching it."
    return 0
  fi
  ula="$(od -An -N5 -tx1 /dev/urandom | tr -d ' \n' \
    | sed 's/^\(..\)\(....\)\(....\)$/fd\1:\2:\3/')"
  tmp="$(mktemp)"
  python3 -c 'import json, os, sys
cfg, ula = sys.argv[1], sys.argv[2]
d = json.load(open(cfg)) if os.path.exists(cfg) else {}
d["ipv6"] = True
d.setdefault("fixed-cidr-v6", ula + "::/64")
d["ip6tables"] = True
pools = d.get("default-address-pools") or []
if pools and not any(":" in p.get("base", "") for p in pools):
    pools.append({"base": ula + ":8000::/49", "size": 64})
    d["default-address-pools"] = pools
d.setdefault("default-network-opts", {}).setdefault("bridge", {})["com.docker.network.enable_ipv6"] = "true"
sys.stdout.write(json.dumps(d, indent=2) + "\n")' "$cfg" "$ula" >"$tmp" 2>&9 || {
    err "Could not parse $cfg as JSON, leaving it untouched."
    rm -f "$tmp"; return 0
  }
  if command -v dockerd >/dev/null 2>&1 && ! dockerd --validate --config-file="$tmp" >&9 2>&9; then
    err "The IPv6 Docker config failed validation, leaving $cfg untouched."
    rm -f "$tmp"; return 0
  fi
  [ -f "$cfg" ] && cp "$cfg" "$cfg.deplo-ipv6-bak"
  mkdir -p /etc/docker
  install -m 0644 "$tmp" "$cfg"
  rm -f "$tmp"
  running="$(foreign_running)"
  if [ "${running:-0}" -gt 0 ]; then
    ok "IPv6 written to $cfg"
    err "Docker is running $running app container(s), so it was NOT restarted."
    err "Apply it in a maintenance window: systemctl restart docker, then re-run this."
    return 0
  fi
  spin_start "Giving Docker networks IPv6 ($ula::/48)"
  systemctl restart docker >&9 2>&9 || true
  local i=0
  until docker info >/dev/null 2>&1; do
    i=$((i + 1)); [ "$i" -ge 15 ] && break
    sleep 1
  done
  if docker info >/dev/null 2>&1; then
    spin_ok "Docker networks get IPv6" "$ula::/48"
  else
    spin_err "Docker did not come back with IPv6 - rolling back."
    if [ -f "$cfg.deplo-ipv6-bak" ]; then mv "$cfg.deplo-ipv6-bak" "$cfg"; else rm -f "$cfg"; fi
    systemctl restart docker >&9 2>&9 || true
  fi
}

# `--ipv6` when this install serves on IPv6, for the networks it creates itself.
ipv6_net_flag() { [ "$IP_FAMILY" = ipv6 ] && printf -- '--ipv6'; return 0; }

# A network keeps the setting it was created with. Deplo's own are re-made with
# IPv6 and their containers moved across live, under the same names.
ensure_networks_ipv6() {
  [ "$IP_FAMILY" = ipv6 ] || return 0
  grep -q '"com.docker.network.enable_ipv6"' /etc/docker/daemon.json 2>/dev/null || return 0
  local net ids id alias moved=0
  for net in $(docker network ls --format '{{.Name}}' 2>/dev/null \
      | grep -E '^deplo(-(env|team|preview)-.+)?$' || true); do
    [ "$(docker network inspect -f '{{.EnableIPv6}}' "$net" 2>/dev/null)" = true ] && continue
    ids="$(docker network inspect -f '{{range $k, $v := .Containers}}{{$k}} {{end}}' "$net" 2>/dev/null || true)"
    for id in $ids; do docker network disconnect -f "$net" "$id" >&9 2>&9 || true; done
    if ! docker network rm "$net" >&9 2>&9; then
      warn "Could not give the '$net' network IPv6; it keeps IPv4 only."
      for id in $ids; do docker network connect "$net" "$id" >&9 2>&9 || true; done
      continue
    fi
    docker network create --ipv6 "$net" >&9 2>&9
    for id in $ids; do
      alias="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.service"}}' "$id" 2>/dev/null || true)"
      docker network connect ${alias:+--alias "$alias"} "$net" "$id" >&9 2>&9 || true
    done
    moved=$((moved + 1))
  done
  [ "$moved" -eq 0 ] || ok "Moved $moved existing $(plural "$moved" network) onto IPv6"
}

# DNS64 hands out IPv6 for IPv4-only sites, but Java, Ruby and busybox dial the
# IPv4 first and stop there. deplo-clat gives the host an IPv4 that tayga carries
# to the same NAT64 (464XLAT), so those reach them too.
CLAT_BIN="${CLAT_BIN:-/usr/local/sbin/deplo-clat}"
CLAT_UNIT="${CLAT_UNIT:-/etc/systemd/system/deplo-clat.service}"

install_tayga() {
  command -v tayga >/dev/null 2>&1 && return 0
  if command -v apt-get >/dev/null 2>&1; then
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq tayga >&9 2>&9 \
      || { apt-get update -qq >&9 2>&9 && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq tayga >&9 2>&9; }
  elif command -v dnf >/dev/null 2>&1; then dnf install -y -q tayga >&9 2>&9
  elif command -v yum >/dev/null 2>&1; then yum install -y -q tayga >&9 2>&9
  elif command -v zypper >/dev/null 2>&1; then zypper --non-interactive install -y tayga >&9 2>&9
  elif command -v apk >/dev/null 2>&1; then apk add --no-cache tayga >&9 2>&9
  fi
  command -v tayga >/dev/null 2>&1
}

# The host's private /96 for the translated side, the same on every re-run.
clat_ula() {
  local id
  id="$(sha256sum /etc/machine-id 2>/dev/null | cut -c1-10 || true)"
  [ -n "$id" ] || id="$(od -An -N5 -tx1 /dev/urandom | tr -d ' \n')"
  printf 'fd%s:%s:%s:6464::' "${id:0:2}" "${id:2:4}" "${id:6:4}"
}

clat_script() {
  sed -e "s/@ULA@/$1/" -e "s|@FALLBACK@|${2:-}|" <<'CLAT'
#!/bin/sh
# Written by the Deplo installer: IPv4 for an IPv6-only server, through NAT64.
# https://deplo.build/docs/reference/installers#install-deplo
set -eu
DEV=deplo-clat
ULA=@ULA@
# The prefix found at install: IPv4 keeps working when DNS64 is gone, through A records.
FALLBACK=@FALLBACK@
CONF=/run/deplo-clat/tayga.conf

down() {
  ip link del "$DEV" 2>/dev/null || true
  ip6tables -t nat -D POSTROUTING -s "${ULA}/96" ! -o "$DEV" -j MASQUERADE 2>/dev/null || true
  ip6tables -D FORWARD -i "$DEV" -j ACCEPT 2>/dev/null || true
  ip6tables -D FORWARD -o "$DEV" -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT 2>/dev/null || true
}

# The first 96 bits of what DNS64 makes of ipv4only.arpa (RFC 7050).
nat64_prefix() {
  getent ahostsv6 ipv4only.arpa | awk '
    { n = split(tolower($1), p, "::"); if (n > 2) next
      nh = p[1] == "" ? 0 : split(p[1], h, ":"); nt = (n < 2 || p[2] == "") ? 0 : split(p[2], t, ":")
      k = 0; for (i = 1; i <= nh; i++) g[++k] = h[i]
      for (i = 0; i < 8 - nh - nt; i++) g[++k] = "0"
      for (i = 1; i <= nt; i++) g[++k] = t[i]
      if (k == 8 && g[7] ~ /^0*c000$/ && g[8] ~ /^0*a[ab]$/) {
        printf "%s:%s:%s:%s:%s:%s::/96\n", g[1], g[2], g[3], g[4], g[5], g[6]; found = 1; exit } }
    END { exit !found }'
}

run() {
  down
  prefix="$(nat64_prefix || echo "$FALLBACK")"
  [ -n "$prefix" ] || { echo "deplo-clat: DNS64 gave no NAT64 prefix for ipv4only.arpa" >&2; exit 1; }
  mkdir -p /run/deplo-clat
  printf 'tun-device %s\nipv4-addr 192.0.0.2\nipv6-addr %s2\nprefix %s\nmap 192.0.0.1 %s1\ndata-dir /run/deplo-clat\n' \
    "$DEV" "$ULA" "$prefix" "$ULA" >"$CONF"
  tayga --config "$CONF" --mktun >/dev/null
  ip link set "$DEV" up
  ip addr add 192.0.0.1/32 dev "$DEV"
  # Last resort only: a real IPv4 default route, should one ever appear, wins.
  ip route add default dev "$DEV" src 192.0.0.1 mtu 1480 metric 4096
  ip -6 route replace "${ULA}/96" dev "$DEV"
  sysctl -qw net.ipv4.ip_forward=1 net.ipv6.conf.all.forwarding=1
  ip6tables -t nat -A POSTROUTING -s "${ULA}/96" ! -o "$DEV" -j MASQUERADE
  ip6tables -I FORWARD -i "$DEV" -j ACCEPT
  ip6tables -I FORWARD -o "$DEV" -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT
  echo "deplo-clat: IPv4 through NAT64 $prefix"
  exec tayga --config "$CONF" --nodetach
}

case "${1:-run}" in
  down) down ;;
  prefix) nat64_prefix ;;
  *) run ;;
esac
CLAT
}

clat_unit() {
  cat <<UNIT
[Unit]
Description=Deplo: IPv4 for this IPv6-only server, through NAT64
Wants=network-online.target
After=network-online.target nss-lookup.target

[Service]
ExecStart=$CLAT_BIN run
ExecStopPost=$CLAT_BIN down
Restart=always
RestartSec=15

[Install]
WantedBy=multi-user.target
UNIT
}

ensure_clat() {
  [ "$IPV6_ONLY" = true ] || return 0
  spin_start "Giving this server IPv4 through NAT64"
  if ! install_tayga; then
    spin_err "tayga could not be installed: an app that dials IPv4 first cannot reach IPv4-only sites."
    return 0
  fi
  local script unit ula fallback
  ula="$(clat_ula)"
  fallback="$(sed -n 's/^FALLBACK=//p' "$CLAT_BIN" 2>/dev/null || true)"
  [ -n "$fallback" ] || fallback="$(clat_script "$ula" | sh -s prefix 2>/dev/null || true)"
  script="$(clat_script "$ula" "$fallback")"
  unit="$(clat_unit)"
  if [ "$script" != "$(cat "$CLAT_BIN" 2>/dev/null)" ] || [ "$unit" != "$(cat "$CLAT_UNIT" 2>/dev/null)" ] \
    || ! systemctl is-active --quiet deplo-clat 2>/dev/null; then
    mkdir -p "$(dirname "$CLAT_BIN")"
    printf '%s\n' "$script" >"$CLAT_BIN"
    chmod 755 "$CLAT_BIN"
    printf '%s\n' "$unit" >"$CLAT_UNIT"
    systemctl daemon-reload >&9 2>&9 || true
    systemctl enable deplo-clat >&9 2>&9 || true
    systemctl restart deplo-clat >&9 2>&9 || true
  fi
  local i=0
  until curl -4 -sS -o /dev/null --max-time 5 https://github.com </dev/null 2>&9; do
    i=$((i + 1))
    if [ "$i" -ge 5 ]; then
      spin_err "No IPv4 through NAT64: an app that dials IPv4 first may fail. Inspect: journalctl -u deplo-clat"
      return 0
    fi
    sleep 2
  done
  spin_ok "IPv4 through NAT64" "apps that dial IPv4 first reach IPv4-only sites"
}
# ==== end Deplo IPv6 ==========================================================
