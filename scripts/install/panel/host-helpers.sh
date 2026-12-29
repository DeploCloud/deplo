# --- small helpers ------------------------------------------------------------

# A routable domain needs a dot and must not be a local/mDNS name.
is_real_domain() {
  case "$1" in
    "" | localhost | *.local | *.localdomain) return 1 ;;
    *.*) return 0 ;;
    *) return 1 ;;
  esac
}

# The host in what was typed or pasted as the domain: an address bar gives https://panel.acme.com/ too.
domain_host() {
  local d
  d="$(printf '%s' "$1" | tr 'A-Z' 'a-z')"
  d="${d#http://}"; d="${d#https://}"; d="${d%%/*}"
  case "$d" in *:*:*) ;; *:*) d="${d%%:*}" ;; esac
  printf '%s' "${d%.}"
}

# The 8-char hex of an IPv4, the label the wildcard routes on: 1.2.3.4 -> 01020304.
# KEEP IN SYNC with `ipToHex` in lib/deploy/domains.ts.
ip_hex() {
  local IFS=.
  case "$1" in "" | *[!0-9.]*) return 1 ;; esac
  # shellcheck disable=SC2086
  set -- $1
  [ $# -eq 4 ] || return 1
  # `10#0$n` so a zero-padded or empty octet is not read as octal, which under
  # `set -e` would end the install on an arithmetic error.
  printf '%02x%02x%02x%02x' "$((10#0$1))" "$((10#0$2))" "$((10#0$3))" "$((10#0$4))"
}

# KEEP IN SYNC with `isIpv4` in lib/deploy/domains.ts.
is_ipv4() {
  local IFS=. o
  case "$1" in "" | *[!0-9.]* | *.) return 1 ;; esac
  # shellcheck disable=SC2086
  set -- $1
  [ $# -eq 4 ] || return 1
  for o in "$@"; do
    case "$o" in "" | 0?* | ????*) return 1 ;; esac
    [ "$o" -le 255 ] || return 1
  done
}

# The label an address rides in under deplo.site: an IPv4 in hex, an IPv6 as
# v6-<groups>, compressed unless the run of zeros sits at an end (a label cannot
# end in a dash). KEEP IN SYNC with `ipLabel` in lib/deploy/domains.ts.
ip_label() {
  case "$1" in *:*) ;; *) ip_hex "$1"; return ;; esac
  printf '%s\n' "$1" | tr 'A-F' 'a-f' | awk -F'::' '
    NF > 2 { exit 1 }
    {
      nh = ($1 == "") ? 0 : split($1, h, ":")
      nt = (NF < 2 || $2 == "") ? 0 : split($2, t, ":")
      if (NF == 1 && nh != 8) exit 1
      if (nh + nt > 7 && NF == 2) exit 1
      n = 0
      for (i = 1; i <= nh; i++) g[++n] = h[i]
      for (i = 0; i < 8 - nh - nt; i++) g[++n] = "0"
      for (i = 1; i <= nt; i++) g[++n] = t[i]
      for (i = 1; i <= 8; i++) {
        if (length(g[i]) > 4 || g[i] !~ /^[0-9a-f]+$/) exit 1
        sub(/^0+/, "", g[i]); if (g[i] == "") g[i] = "0"
      }
      bs = 0; bl = 0; l = 0
      for (i = 1; i <= 8; i++)
        if (g[i] == "0") { if (l == 0) s = i; l++; if (l > bl) { bl = l; bs = s } } else l = 0
      out = g[1]
      if (bl >= 2 && bs > 1 && bs + bl <= 8) {
        for (i = 2; i < bs; i++) out = out "-" g[i]
        out = out "-"
        for (i = bs + bl; i <= 8; i++) out = out "-" g[i]
      } else for (i = 2; i <= 8; i++) out = out "-" g[i]
      printf "v6-%s", out
    }'
}

# A name the installer or the panel generated for some address of this host -
# never mistaken for a domain somebody chose, whichever kind it embeds.
is_generated_host() {
  case "$1" in deplo-*.deplo.site | deplo-*.nip.io | deplo-*.sslip.io) return 0 ;; esac
  return 1
}

# Traefik mints its own default certificate at EVERY start (measured), so both
# things that remember one break on a restart: the fingerprint an agent pins at
# enrollment, and the exception a browser accepted. Ours is minted once and kept.
# Never fatal: without it Traefik falls back to its own, which is today's
# behaviour.
# Named after the IP ONLY. Traefik treats a certificate it was handed as covering
# every name in it - so one carrying the panel's host meant "no ACME certificate
# generation required" and a dashboard that stayed self-signed for good (measured).
ensure_default_cert() {
  if [ -s "$DEFAULT_CERT_PEM" ] && [ -s "$DEFAULT_CERT_KEY" ]; then
    openssl x509 -in "$DEFAULT_CERT_PEM" -noout -ext subjectAltName 2>/dev/null | grep -q 'DNS:' \
      || return 0
    rm -f "$DEFAULT_CERT_PEM" "$DEFAULT_CERT_KEY"
  fi
  mkdir -p "$CERT_DIR"
  openssl req -x509 -newkey rsa:2048 -sha256 -days 3650 -nodes \
    -keyout "$DEFAULT_CERT_KEY" -out "$DEFAULT_CERT_PEM" \
    -subj "/CN=Deplo" \
    -addext "subjectAltName=IP:$TARGET_IP" >&9 2>&9 || {
    rm -f "$DEFAULT_CERT_KEY" "$DEFAULT_CERT_PEM"
    return 1
  }
  chmod 600 "$DEFAULT_CERT_KEY"
  chmod 644 "$DEFAULT_CERT_PEM"
}

is_private_ip() {
  case "$1" in
    10.*|127.*|169.254.*|192.168.*|100.6[4-9].*|100.[7-9][0-9].*|100.1[0-1][0-9].*|100.12[0-7].*) return 0 ;;
    172.1[6-9].*|172.2[0-9].*|172.3[0-1].*) return 0 ;;
    *) return 1 ;;
  esac
}

# A generated host built on a private address: no authority can validate it, and every
# failed try counts against Let's Encrypt's limits.
# KEEP IN SYNC with isPrivateTemporaryAddress in lib/deploy/domains.ts.
private_generated_host() {
  local hex="${1%%.*}"
  case "$1" in *-*.deplo.site | *-*.nip.io | *-*.sslip.io) ;; *) return 1 ;; esac
  hex="${hex##*-}"
  case "$hex" in *[!0-9a-fA-F]*) return 1 ;; ????????) ;; *) return 1 ;; esac
  is_private_ip "$((16#${hex:0:2})).$((16#${hex:2:2})).$((16#${hex:4:2})).$((16#${hex:6:2}))"
}

# A host served over HTTPS on the proxy's own certificate, with none ordered.
# KEEP IN SYNC with servesOwnCertificate in lib/deploy/domains.ts.
own_certificate_host() { is_ipv4 "$1" || private_generated_host "$1"; }

detect_ip() {
  local ip=""
  ip="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") print $(i+1)}' | head -n1 || true)"
  [ -z "$ip" ] && ip="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
  [ -z "$ip" ] && ip="127.0.0.1"
  printf '%s' "$ip"
}

# The address the WORLD sees, which behind NAT (a home lab, an LXC container, a
# hypervisor bridge) is not the one above - and printing only the private one
# hands people a dashboard URL that answers from nowhere but the box itself.
detect_public_ip() {
  [ "${DEPLO_SKIP_NET_CHECKS:-0}" = 1 ] && return 1
  local u ip
  for u in https://api.ipify.org https://ifconfig.me/ip https://icanhazip.com; do
    ip="$(curl -fsS --max-time 4 "$u" 2>/dev/null </dev/null | tr -d '[:space:]')" || true
    case "$ip" in ""|*[!0-9.]*) continue ;; esac
    printf '%s' "$ip"; return 0
  done
  return 1
}

# ss, then netstat, then "cannot tell" - never a false accusation.
port_in_use() {
  if command -v ss >/dev/null 2>&1; then
    ss -ltnH 2>/dev/null | awk '{print $4}' | grep -Eq "[:.]$1\$" && return 0
    return 1
  elif command -v netstat >/dev/null 2>&1; then
    netstat -ltn 2>/dev/null | awk '{print $4}' | grep -Eq "[:.]$1\$" && return 0
    return 1
  fi
  return 2
}

port_holder() {
  local who=""
  if command -v ss >/dev/null 2>&1; then
    who="$(ss -ltnpH 2>/dev/null | awk -v p="$1" '$4 ~ "[:.]"p"$" {print $NF}' \
      | sed -n 's/.*users:((\"\([^\"]*\)\".*/\1/p' | head -n1 || true)"
  fi
  printf '%s' "$who"
}
