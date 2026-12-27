#!/usr/bin/env bash
# Generated from scripts/install/: edit the parts there, then run `bun run gen:installers`.
#
# Deplo SERVER-AGENT installer. Run on a Linux host to turn it into a Deplo
# server: installs Docker (if absent) + the `deplo-agent` binary, writes a
# systemd unit, and starts the agent in BOOTSTRAP mode. The agent then generates
# its own key, sends a CSR to the control plane, gets a signed cert, and starts
# serving - at which point the server flips to "online" in the dashboard. The
# control plane NEVER SSHes into this box; the agent connects out.
#
# You do not run this by hand from memory - the dashboard's "Add remote server"
# gives you the exact command, already filled in:
#
#   curl -fsSL https://<deplo>/install-agent.sh --output ~/deplo-agent-install.sh &&
#     echo <TOKEN> | sudo bash ~/deplo-agent-install.sh - <URL> [FINGERPRINT]
#
# Args (positional):
#   $1  TOKEN        one-time bootstrap token (single-use, ~1h expiry), or `-`
#                    to read it from stdin (token-stdin), off every command line
#   $2  URL          the control plane's public base URL (http(s)://host[:port])
#   $3  FINGERPRINT  (optional) sha256 of the control plane's TLS cert to pin;
#                    present over HTTPS, absent over plain HTTP (the token then
#                    binds the response via HMAC instead).
#
# Flags, anywhere among the args: --check (preflight only), --force (install even
# if the preflight failed), --ipv4 | --ipv6 (set Docker up for that kind of
# address; an IPv6-only host is set up for IPv6 on its own), --plain,
# --no-color, --quiet, --help.
#
# The agent binary ships as a GitHub Release asset (DeploCloud/deplo-agent).
# The control plane serves this script over its own domain and substitutes the
# release's per-arch download URL + sha256 below (read from the release's
# checksums.txt at serve time) - the script REFUSES to run a binary whose
# checksum does not match (P2), even though the bytes come from github.com.
set -Eeuo pipefail

# --- Substituted by the control plane when it serves the script. One URL+sha
# pair per Linux arch; the script selects by `uname -m` below. An arch the
# release didn't publish is left empty and the script errors on that host.
# (When read straight from the repo these stay placeholders and the guard below
# refuses to run - this file is a template, fetched via /install-agent.sh.)
AGENT_VERSION="__AGENT_VERSION__"
AGENT_URL_AMD64="__AGENT_URL_AMD64__"
AGENT_SHA256_AMD64="__AGENT_SHA256_AMD64__"
AGENT_URL_ARM64="__AGENT_URL_ARM64__"
AGENT_SHA256_ARM64="__AGENT_SHA256_ARM64__"

INSTALL_DIR="/usr/local/bin"
AGENT_BIN="$INSTALL_DIR/deplo-agent"
AGENT_DATA="/var/lib/deplo-agent"
UNIT="/etc/systemd/system/deplo-agent.service"

# A STORAGE-ONLY host: the agent is installed to hold backups and nothing else.
# No Docker, no address pools, no Traefik, and no `docker` group on the unit -
# systemd refuses to start a service whose SupplementaryGroups does not exist
# (status=216/GROUP), which under `set -e` aborts this script at the last line.
# Set from the dashboard's Add server dialog, which prefixes the copy-paste
# command with DEPLO_STORAGE_ONLY=1 when the box is ticked.
STORAGE_ONLY="${DEPLO_STORAGE_ONLY:-0}"
# A BUILD SERVER: Docker and the address pools exactly as usual (it runs the whole
# build pipeline), but no Traefik - nothing is routed to a host that runs nothing.
# Set from the dashboard's Add server dialog, which prefixes the copy-paste command
# with DEPLO_BUILD_ONLY=1 when "Only build" is chosen.
BUILD_ONLY="${DEPLO_BUILD_ONLY:-0}"
# A MIGRATION SOURCE: another platform's host, which Deplo installs an agent on
# for one purpose - reading the volumes it is importing. It is the narrowest
# install there is, and deliberately: Docker is already there and is never
# installed, the address pools are NOT rewritten (that edits /etc/docker/
# daemon.json and can restart the daemon under a live workload), no Traefik, and
# not even the `deplo` network. What is left on the box is the unit, the
# binary and the agent state dir - exactly what the agent's SelfUninstall removes
# when the migration ends.
# Set by the import wizard, which prefixes the command with DEPLO_IMPORT_ONLY=1.
IMPORT_ONLY="${DEPLO_IMPORT_ONLY:-0}"
# A server of a hosting Deplo (DEP-287): the dashboard prefixes the command with DEPLO_HOSTING=1.
HOSTING="${DEPLO_HOSTING:-0}"
NO_USERNS_REMAP="${DEPLO_NO_USERNS_REMAP:-0}"

UI_LOG="${DEPLO_LOG_FILE:-/var/log/deplo-agent-install.log}"
UI_ACTION="install"
# ==== Deplo terminal UI ======================================================
# One renderer for install.sh, install-agent.sh and uninstall.sh. It degrades on
# purpose: no TTY, NO_COLOR, TERM=dumb or a non-UTF-8 locale drops to plain ASCII
# carrying the same words, because installer output is what people paste into a
# bug report. Everything printed also lands in $UI_LOG, stripped of escapes.

UI_COLOR=0; UI_UNICODE=0; UI_TTY=0; UI_QUIET=0; UI_DEPTH=256
UI_PHASE=""; UI_T0=0
# The transcript gets EVERYTHING: every command bash runs, and the output of each
# one - apt, docker, systemd, curl. DEPLO_TRACE=0 keeps only the output.
UI_TRACE="${DEPLO_TRACE:-1}"

ui_init() {
  [ -t 1 ] && UI_TTY=1
  UI_COLOR=$UI_TTY
  [ -n "${NO_COLOR:-}" ] && UI_COLOR=0
  case "${TERM:-}" in dumb) UI_COLOR=0 ;; esac
  case "${LC_ALL:-${LC_CTYPE:-${LANG:-}}}" in *[Uu][Tt][Ff]*8*) UI_UNICODE=1 ;; esac
  if [ "${UI_FORCE_PLAIN:-0}" = 1 ]; then UI_COLOR=0; UI_UNICODE=0; fi
  [ "${UI_FORCE_NOCOLOR:-0}" = 1 ] && UI_COLOR=0

  C_OFF=""; C_B=""; C_DIM=""; C_OK=""; C_WARN=""; C_ERR=""; C_ACC=""
  if [ "$UI_COLOR" = 1 ]; then
    case "${COLORTERM:-}" in
      truecolor|24bit) UI_DEPTH=16777216 ;;
      *) UI_DEPTH="$(tput colors 2>/dev/null || echo 8)" ;;
    esac
    case "$UI_DEPTH" in *[!0-9]*|"") UI_DEPTH=8 ;; esac
    C_OFF=$'\033[0m'; C_B=$'\033[1m'; C_DIM=$'\033[2m'
    C_OK=$'\033[32m'; C_WARN=$'\033[33m'; C_ERR=$'\033[31m'; C_ACC=$'\033[36m'
    if [ "$UI_DEPTH" -ge 256 ]; then
      C_ACC=$'\033[38;5;75m'; C_DIM=$'\033[38;5;244m'
    fi
  fi

  if [ "$UI_UNICODE" = 1 ]; then
    G_OK="✔"; G_WARN="!"; G_ERR="✖"; G_SKIP="·"; G_STEP="›"; G_ARROW="→"; G_BAR="▌"
    G_TL="╭"; G_TR="╮"; G_BL="╰"; G_BR="╯"; G_H="─"; G_V="│"
    UI_SPIN="⠋ ⠙ ⠹ ⠸ ⠼ ⠴ ⠦ ⠧ ⠇ ⠏"
  else
    G_OK="ok"; G_WARN=" !"; G_ERR="!!"; G_SKIP="--"; G_STEP=".."; G_ARROW="->"; G_BAR="=="
    G_TL="+"; G_TR="+"; G_BL="+"; G_BR="+"; G_H="-"; G_V="|"
    UI_SPIN="| / - \\"
  fi
  UI_SPIN_DELAY=0.08
  sleep 0.08 2>/dev/null || UI_SPIN_DELAY=1

  UI_W="$( { [ "$UI_TTY" = 1 ] && tput cols; } 2>/dev/null || echo 80)"
  [ "${UI_W:-0}" -lt 40 ] 2>/dev/null && UI_W=80
  [ "$UI_W" -gt 84 ] && UI_W=84

  UI_T0=$SECONDS
  # fd 9 IS the transcript, for the trace and for every command redirected to it.
  # 0600 before a single byte is written: it carries whatever the commands print.
  if : >>"$UI_LOG" 2>/dev/null; then
    chmod 600 "$UI_LOG" 2>/dev/null || true
    exec 9>>"$UI_LOG"
  else
    UI_LOG=/dev/null
    exec 9>/dev/null
  fi
  ui_log "=== Deplo $UI_ACTION $(date -u '+%Y-%m-%dT%H:%M:%SZ') - args: $* ==="
  ui_log "=== $(uname -srm) - $(id -un)@$(hostname 2>/dev/null || echo '?') ==="
  [ "${UI_TRACE:-1}" = 1 ] && ui_log "=== every command is traced; grep -v '^+' for command output only ==="
  # No `date` in PS4: it would fork once per traced command. Elapsed seconds is
  # the number you actually want when reading back a slow install.
  # `curl | bash` has no source FILE, so `$BASH_SOURCE` is unset - and under
  # `set -u` expanding it in PS4 kills the script at the first traced command,
  # which is the way this installer is normally run.
  UI_SRC="${BASH_SOURCE[0]:-stdin}"
  PS4="+ \${SECONDS}s ${UI_SRC##*/}:\${LINENO}: "
  # Without this the trace goes to stderr, i.e. over the top of the interface.
  BASH_XTRACEFD=9
  trace_on
}

# Tracing goes quiet around anything holding a secret. The file is 0600 root-only,
# but a transcript gets tarred up and pasted into an issue, and DEPLO_SECRET
# decrypts every backup this instance ever wrote.
trace_off() { set +x; }
trace_on() { [ "${UI_TRACE:-1}" = 1 ] && set -x; return 0; }

ui_log() { printf '%s\n' "$*" >&9 2>/dev/null || true; }

# Marker + message, the one line shape every status in this script uses.
ui_line() { # $1 colour  $2 glyph  $3 text  $4 suffix  $5 non-empty = print even when quiet
  local suffix=""
  [ -n "${4:-}" ] && suffix=" ${C_DIM}${4}${C_OFF}"
  ui_log "  [${2}] ${3}${4:+  ${4}}"
  { [ "$UI_QUIET" = 1 ] && [ -z "${5:-}" ]; } && return 0
  if [ "$UI_UNICODE" = 1 ]; then printf '  %b%s%b %s%b\n' "$1" "$2" "$C_OFF" "$3" "$suffix"
  else printf '  %b[%s]%b %s%b\n' "$1" "$2" "$C_OFF" "$3" "$suffix"; fi
}

ok()   { ui_line "$C_OK"   "$G_OK"   "$1" "${2:-}"; }
warn() { ui_line "$C_WARN" "$G_WARN" "$1" "${2:-}" force; }
step() { ui_line "$C_ACC"  "$G_STEP" "$1" "${2:-}"; }
skip() { ui_line "$C_DIM"  "$G_SKIP" "$1" "${2:-}"; }
err()  {
  [ -n "${FIRST_ERR:-}" ] || FIRST_ERR="$1"
  ui_log "  [!!] $1"
  if [ "$UI_UNICODE" = 1 ]; then printf '  %b%s%b %s\n' "$C_ERR" "$G_ERR" "$C_OFF" "$1" >&2
  else printf '  %b[!!]%b %s\n' "$C_ERR" "$C_OFF" "$1" >&2; fi
}
# Indented to land exactly under the message it explains, in both glyph sets.
note() {
  ui_log "      $1"
  [ "$UI_QUIET" = 1 ] && return 0
  local ind="    "
  [ "$UI_UNICODE" = 1 ] || ind="       "
  printf '%s%b%s%b\n' "$ind" "$C_DIM" "$1" "$C_OFF"
}
blank() { [ "$UI_QUIET" = 1 ] || printf '\n'; ui_log ""; }

phase() {
  UI_PHASE="$1"
  ui_log ""; ui_log "-- $1 --"
  [ "$UI_QUIET" = 1 ] && return 0
  printf '\n %b%s%b %b%s%b\n' "$C_ACC" "$G_BAR" "$C_OFF" "$C_B" "$1" "$C_OFF"
}

# --- the header ---------------------------------------------------------------
# What is running, which version of it, and one line telling a first-time reader
# what is about to happen to their machine.
ui_title() {
  [ "$UI_QUIET" = 1 ] && return 0
  ui_log "== $1 =="
  printf '\n %b%s%b\n' "$C_B" "$1" "$C_OFF"
  if [ -n "${2:-}" ]; then
    ui_log "   $2"
    printf ' %b%s%b\n' "$C_DIM" "$2" "$C_OFF"
  fi
  return 0
}

# --- spinner ------------------------------------------------------------------
UI_SPIN_PID=""; UI_SPIN_MSG=""; UI_SPIN_T0=0

spin_start() {
  UI_SPIN_MSG="$1"; UI_SPIN_T0=$SECONDS
  ui_log "  [..] $1"
  if [ "$UI_TTY" != 1 ] || [ "$UI_QUIET" = 1 ]; then
    [ "$UI_QUIET" = 1 ] || step "$1"
    return 0
  fi
  printf '\033[?25l'
  (
    set +x                     # 12 traced lines a second, otherwise
    trap 'exit 0' TERM INT
    frames=($UI_SPIN); n=${#frames[@]}; i=0
    while :; do
      printf '\r\033[2K  %b%s%b %s' "$C_ACC" "${frames[$((i % n))]}" "$C_OFF" "$UI_SPIN_MSG"
      i=$((i + 1)); sleep "$UI_SPIN_DELAY"
    done
  ) & UI_SPIN_PID=$!
}

spin_kill() {
  [ -n "$UI_SPIN_PID" ] || return 0
  kill "$UI_SPIN_PID" 2>/dev/null || true
  wait "$UI_SPIN_PID" 2>/dev/null || true
  UI_SPIN_PID=""
  [ "$UI_TTY" = 1 ] && printf '\r\033[2K\033[?25h'
  return 0
}

# Elapsed time, shown only once it is worth reading.
spin_elapsed() {
  local d=$(( SECONDS - UI_SPIN_T0 ))
  [ "$d" -ge 2 ] && printf '%ds' "$d"
  return 0
}

# Both the caller's detail and the elapsed time: the detail is the half that says
# what actually happened, and a stopwatch reading is no reason to drop it.
spin_ok() {
  local e d; e="$(spin_elapsed)"; d="${2:-}"; spin_kill
  [ -n "$d" ] && [ -n "$e" ] && d="$d ($e)"
  ok "${1:-$UI_SPIN_MSG}" "${d:-$e}"
}
spin_warn() { local e; e="$(spin_elapsed)"; spin_kill; warn "${1:-$UI_SPIN_MSG}" "$e"; }
spin_err()  { spin_kill; err "${1:-$UI_SPIN_MSG}"; }

# Run a command under the spinner, its output going to the transcript only.
# `</dev/null` on purpose: this script may itself be arriving on stdin.
spin_run() {
  local msg="$1"; shift
  spin_start "$msg"
  if "$@" >&9 2>&9 </dev/null; then spin_ok; return 0; fi
  spin_err "$msg"
  return 1
}

# --- summary card -------------------------------------------------------------
ui_pad() { local s="$1" n="$2"; printf '%s' "$s"; local i=${#s}; while [ "$i" -lt "$n" ]; do printf ' '; i=$((i + 1)); done; }
ui_rule() { local n="$1" i=0; while [ "$i" -lt "$n" ]; do printf '%s' "$G_H"; i=$((i + 1)); done; }

card_open() {
  CARD_W=$(( UI_W - 4 ))
  ui_log ""; ui_log "== $1 =="
  [ "$UI_QUIET" = 1 ] && return 0
  local title=" $1 "
  printf '\n %b%s%s%b' "$C_ACC" "$G_TL" "$G_H" "$C_OFF"
  printf '%b%s%b' "$C_B" "$title" "$C_OFF"
  printf '%b%s%s%b\n' "$C_ACC" "$(ui_rule $(( CARD_W - ${#title} - 1 )))" "$G_TR" "$C_OFF"
}

card_kv() {
  ui_log "   $1  $2"
  [ "$UI_QUIET" = 1 ] && return 0
  local key val body pad max
  key="$(ui_pad "$1" 11)"
  val="$2"
  # Truncate rather than let a long value push the right border off the row: a
  # box that only sometimes closes reads as a rendering bug, not as information.
  max=$(( CARD_W - 13 ))
  if [ "${#val}" -gt "$max" ] && [ "$max" -gt 1 ]; then
    if [ "$UI_UNICODE" = 1 ]; then val="${val:0:$((max - 1))}…"; else val="${val:0:$((max - 3))}..."; fi
  fi
  body="  ${key}${val}"
  pad=$(( CARD_W - ${#body} ))
  [ "$pad" -lt 0 ] && pad=0
  printf ' %b%s%b  %b%s%b%s%s%b%s%b\n' \
    "$C_ACC" "$G_V" "$C_OFF" \
    "$C_DIM" "$key" "$C_OFF" "$val" \
    "$(ui_pad "" "$pad")" "$C_ACC" "$G_V" "$C_OFF"
}

card_close() {
  [ "$UI_QUIET" = 1 ] && return 0
  printf ' %b%s%s%s%b\n\n' "$C_ACC" "$G_BL" "$(ui_rule "$CARD_W")" "$G_BR" "$C_OFF"
}

# A fatal shell error (`set -u`, a bad redirect) never reaches the ERR trap, so
# the exit trap is the last place left to name the transcript.
ui_cleanup() {
  local code=$?
  spin_kill; [ "$UI_TTY" = 1 ] && printf '\033[?25h'
  if declare -F ui_on_exit >/dev/null; then ui_on_exit "$code"; fi
  [ "$code" = 0 ] || [ "${UI_ERR_SEEN:-0}" = 1 ] || on_err "" "$code"
  return 0
}

# "1 warning" / "2 warnings" - a count the reader has to decode is a count that
# looks machine-generated.
plural() {
  if [ "$1" = 1 ]; then printf '%s' "$2"; else printf '%s%s' "$2" "${3:-s}"; fi
}

UI_ERR_SEEN=0
on_err() {
  local code=${2:-$?} line="${1:-}" where
  where="exit $code"
  [ -z "$line" ] || where="line $line, exit $code"
  [ "$UI_ERR_SEEN" = 1 ] && exit "$code"
  UI_ERR_SEEN=1
  spin_kill
  blank
  err "The ${UI_ACTION:-install} failed${UI_PHASE:+ during: $UI_PHASE} ($where)."
  [ "$UI_LOG" = /dev/null ] || note "Full transcript: $UI_LOG"
  note "Re-running this script picks up where it stopped."
  exit "$code"
}
# ==== end Deplo terminal UI ==================================================

# --- args ---------------------------------------------------------------------
# Flags are filtered out so the three positionals keep their places: commands
# handed out with the token itself in place of `-` must keep working.
CHECK_ONLY=false
FORCE=false
IP_FAMILY="${DEPLO_IP_FAMILY:-}"
ARGS=()
for a in "$@"; do
  case "$a" in
    --check)     CHECK_ONLY=true ;;
    --force)     FORCE=true ;;
    --ipv4)      IP_FAMILY=ipv4 ;;
    --ipv6)      IP_FAMILY=ipv6 ;;
    --plain)     UI_FORCE_PLAIN=1 ;;
    --no-color)  UI_FORCE_NOCOLOR=1 ;;
    --quiet|-q)  UI_QUIET=1 ;;
    --help|-h)
      ui_init
      ui_title "Deplo Agent Installer"
      printf '   echo <TOKEN> | sudo bash install-agent.sh - <URL> [FINGERPRINT]\n\n'
      printf '   Copy the exact command from the dashboard: Settings > Servers > Add server.\n\n'
      exit 0
      ;;
    *) ARGS+=("$a") ;;
  esac
done

ui_init
trap 'ui_cleanup' EXIT
trap 'spin_kill; printf "\n"; exit 130' INT
trap 'on_err $LINENO' ERR

# `-` reads the token from stdin: argv is world-readable in `ps` for the whole install.
read_token() {
  TOKEN="${1:-}"
  [ "$TOKEN" != - ] || IFS= read -r TOKEN || true
}

trace_off                        # the one-time bootstrap token
read_token "${ARGS[0]:-}"
URL="${ARGS[1]:-}"
FINGERPRINT="${ARGS[2]:-}"
trace_on

HOST_ROLE="server"
[ "$STORAGE_ONLY" = "1" ] && HOST_ROLE="storage-only server"
[ "$BUILD_ONLY" = "1" ] && HOST_ROLE="build server"
[ "$IMPORT_ONLY" = "1" ] && HOST_ROLE="migration source"

# The role rides in the title: on a storage-only or build-only box it changes
# what this script does, so it is not a detail to leave for the summary. And the
# line under it says, in the reader's terms, what this machine becomes.
case "$AGENT_VERSION" in
  [0-9]*) AGENT_TITLE="Deplo Agent Installer - v$AGENT_VERSION" ;;
  *)      AGENT_TITLE="Deplo Agent Installer" ;;      # the unsubstituted template
esac
case "$HOST_ROLE" in
  "build server")        ROLE_LINE="Turns this machine into a build server: it builds images, it runs nothing." ;;
  "storage-only server") ROLE_LINE="Turns this machine into a backup store for Deplo. Nothing is deployed here." ;;
  "migration source")    ROLE_LINE="Installs a read-only agent so Deplo can import this host's volumes." ;;
  *)                     ROLE_LINE="Turns this machine into a Deplo server, so you can deploy apps to it." ;;
esac
[ "$HOST_ROLE" = server ] || AGENT_TITLE="$AGENT_TITLE ($HOST_ROLE)"
ui_title "$AGENT_TITLE" "$ROLE_LINE"

if [ -z "${TOKEN:+set}" ] || [ -z "$URL" ]; then   # the trace shows `set`, never the token
  err "Usage: echo <token> | install-agent.sh - <control-plane-url> [fingerprint]"
  note "Copy the exact command from the dashboard's Add remote server dialog."
  exit 1
fi
# Detect the UNSUBSTITUTED template (someone ran the repo copy directly). The
# control plane fills the values above via a plain text replace of the sentinel
# tokens, so this check must NOT contain an exact token, otherwise it would be
# rewritten to the real value too and the guard would always fire on the rendered
# script. Match the sentinel's shape with a glob (the token split by a `*`) so the
# exact string never appears literally anywhere a replace could touch.
case "$AGENT_URL_AMD64" in
  *__AGENT_URL*AMD64__*)
    err "This script must be fetched from the control plane (/install-agent.sh),"
    note "which fills in the binary URL + checksum. Don't run the repo copy directly."
    exit 1
    ;;
esac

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

# ==============================================================================
# 0. Preflight
# ==============================================================================
# Everything knowable before the host is touched. The expensive mistake this
# catches is a control plane that cannot be reached: the agent would install
# cleanly, call home into the void, and the server would sit at "offline"
# forever with nothing on this box saying why.
phase "Preflight"

PF_FAIL=0
PF_WARN=0
pf_fail() { PF_FAIL=$((PF_FAIL + 1)); err "$1"; [ -n "${2:-}" ] && note "$2"; return 0; }
pf_warn() { PF_WARN=$((PF_WARN + 1)); warn "$1"; [ -n "${2:-}" ] && note "$2"; return 0; }

if [ "$(id -u)" -ne 0 ]; then
  err "The agent is a system service, so this has to run as root."
  note "Copy the command from the dashboard - it already carries sudo."
  exit 1
fi

OS_NAME="$( . /etc/os-release 2>/dev/null && printf '%s %s' "${NAME:-Linux}" "${VERSION_ID:-}" || true )"
case "$(uname -m)" in
  x86_64|amd64|aarch64|arm64) ok "${OS_NAME:-Linux} on $(uname -m)" ;;
  *) pf_fail "Unsupported architecture '$(uname -m)'." "The Deplo agent ships linux/amd64 and linux/arm64 only." ;;
esac

MISSING=""
for bin in curl sha256sum systemctl; do
  command -v "$bin" >/dev/null 2>&1 || MISSING="$MISSING $bin"
done
if [ -n "$MISSING" ]; then
  pf_fail "Missing required tool(s):$MISSING." "Install them with this system's package manager and re-run."
else
  ok "curl, sha256sum and systemd present"
fi

DISK_GB="$(df -PBG / 2>/dev/null | awk 'NR==2 {gsub("G","",$4); print $4}' || true)"
if [ "${DISK_GB:-0}" -ge 30 ]; then ok "Disk: ${DISK_GB} GB free on /"
elif [ "${DISK_GB:-0}" -ge 5 ]; then pf_warn "${DISK_GB} GB free on /." "Images and build caches grow fast; 30 GB is the recommended minimum."
else pf_fail "Only ${DISK_GB:-0} GB free on /." "Free some space and re-run."; fi

# An agent here that answers to ANOTHER panel would be taken over by this install, and
# removed again when the migration finishes. Prints that panel's host, or nothing.
foreign_agent_panel() {
  local had="" mine
  if [ -f "$AGENT_DATA/bootstrap.env" ]; then
    had="$(sed -n 's/^DEPLO_BOOTSTRAP_URL=//p' "$AGENT_DATA/bootstrap.env" | tail -n1)"
  fi
  if [ -z "$had" ]; then
    [ -e "$AGENT_DATA/ca.crt" ] && printf 'an earlier install'
    return 0
  fi
  # An IPv6 host keeps its brackets: cut at the first colon, every one would start "[2a".
  had="${had#*://}"; had="${had%%/*}"
  case "$had" in \[*) had="${had%%]*}]" ;; *) had="${had%%:*}" ;; esac
  mine="${URL#*://}"; mine="${mine%%/*}"
  case "$mine" in \[*) mine="${mine%%]*}]" ;; *) mine="${mine%%:*}" ;; esac
  [ "$had" = "$mine" ] || printf '%s' "$had"
}

# Hosting only (DEP-287): the hosting settings give Docker a fresh store, so a new server starts without
# containers. A reinstall, and a re-run for the same Deplo, keep what they have; --force does not skip this.
refuse_used_docker() {
  { [ "$HOSTING" = 1 ] && [ "$STORAGE_ONLY" != 1 ] && [ "$IMPORT_ONLY" != 1 ]; } || return 0
  [ "${DEPLO_REINSTALL:-}" != 1 ] || return 0
  command -v docker >/dev/null 2>&1 || return 0
  if grep -q '^DEPLO_BOOTSTRAP_URL=' "$AGENT_DATA/bootstrap.env" 2>/dev/null && [ -z "$(foreign_agent_panel)" ]; then
    return 0
  fi
  local all found said
  if ! all="$(docker ps -a --format '{{.ID}} {{.Label "com.docker.compose.project.working_dir"}}' 2>/dev/null)"; then
    # The Docker check below reports it.
    [ "$CHECK_ONLY" != true ] || return 0
    err "Docker is installed but its daemon is not answering, so its containers cannot be counted."
    note "Nothing was changed. Start it and re-run: systemctl start docker"
    exit 1
  fi
  # What an interrupted first run left: Deplo's own proxy and DNS cache.
  found="$(printf '%s\n' "$all" | awk -v a="$AGENT_DATA/traefik" -v b="$AGENT_DATA/dns-cache" 'NF && $2 != a && $2 != b { n++ } END { print n + 0 }')"
  [ "$found" != 0 ] || return 0
  said="Docker on this server already has $found container(s): a hosting Deplo needs a clean server."
  if [ "$CHECK_ONLY" = true ]; then
    pf_fail "$said" "Add a server without containers."
    return 0
  fi
  err "$said"
  note "Nothing was changed. Add a server without containers."
  exit 1
}
refuse_used_docker

# Address kind -----------------------------------------------------------------
# Picks how Docker is set up here, never this server's generated addresses: the
# dashboard decides those (Settings > Servers > Advanced).
FAMILY_FLAG="$IP_FAMILY"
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
if [ "$IPV6_ONLY" = true ]; then
  ok "Address: $HOST_V6" "IPv6 only"
elif [ -n "$HOST_V4" ]; then
  ok "Address: $HOST_V4" "${HOST_V6:+and $HOST_V6}"
fi
# The panel and the agent's own download may both be IPv4-only, so NAT64 goes first.
if [ "$IPV6_ONLY" = true ] && [ "$CHECK_ONLY" != true ]; then
  ensure_nat64 || PF_FAIL=$((PF_FAIL + 1))
fi

# The control plane, before anything is installed ------------------------------
case "$URL" in
  http://*|https://*) : ;;
  *) pf_fail "'$URL' is not a control-plane URL." "It must start with http:// or https://. Copy the command from the dashboard." ;;
esac
# The status code, not `curl -f`: "nothing answered" and "answered, but not with
# a healthy panel" send the operator to two different places, and collapsing them
# into one message costs an hour of looking at the wrong thing. %{http_code} is
# 000 only when no HTTP response came back at all.
spin_start "Reaching the control plane at $URL"
CP_CODE="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 10 "$URL/api/health" </dev/null 2>&9 || true)"
ui_log "  reach $URL/api/health -> ${CP_CODE:-none}"
case "${CP_CODE:-000}" in
  2*) spin_ok "Control plane reachable at $URL" ;;
  "" | 000)
    # A panel on a certificate it signed itself (every panel mid-takeover) answers
    # 000 to a verifying curl, which is a different problem from an address that
    # is not there. The agent pins the fingerprint this command carries instead.
    CP_CODE="$(curl -sSk -o /dev/null -w '%{http_code}' --max-time 10 "$URL/api/health" </dev/null 2>&9 || true)"
    ui_log "  reach -k $URL/api/health -> ${CP_CODE:-none}"
    case "${CP_CODE:-000}" in
      2*)
        spin_ok "Control plane reachable at $URL" "its certificate does not verify"
        if [ -n "$FINGERPRINT" ]; then
          note "Deplo signed that certificate itself. The agent pins the fingerprint in"
          note "this command, so it provisions anyway."
        else
          pf_warn "Its certificate does not verify and this command carries no fingerprint." \
            "Copy the command again from Settings > Servers - the dashboard adds one."
        fi
        ;;
      *)
        spin_kill
        pf_fail "Cannot reach $URL from this host." \
          "The agent provisions itself by calling out to that address. Check DNS, egress and any firewall."
        ;;
    esac
    ;;
  *)
    spin_kill
    pf_fail "$URL answered HTTP $CP_CODE, which is not a healthy control plane." \
      "The address is reachable, so check it is the panel's own URL and that the panel has finished starting."
    ;;
esac

# Docker, per role -------------------------------------------------------------
if [ "$STORAGE_ONLY" = "1" ]; then
  skip "Storage-only server: Docker is not needed here"
elif command -v docker >/dev/null 2>&1; then
  if docker info >/dev/null 2>&1; then ok "Docker $(docker --version 2>/dev/null | awk '{print $3}' | tr -d ,), daemon responding"
  else pf_fail "Docker is installed but its daemon is not answering." "Start it: systemctl start docker"; fi
elif [ "$IMPORT_ONLY" = "1" ]; then
  pf_fail "Docker is not installed on this host, so there are no volumes to import."
else
  step "Docker is not installed - the installer will add it"
fi

if [ "$IMPORT_ONLY" = "1" ]; then
  FOREIGN_PANEL="$(foreign_agent_panel)"
  [ -z "$FOREIGN_PANEL" ] || pf_fail "This machine already runs Deplo's agent for another Deplo ($FOREIGN_PANEL)." "Move it from that Deplo's own address with one of its API tokens instead - nothing needs installing here."
fi

# One machine, one server: caught here on the machine, never by its address (ADR-0050). A reinstall of the
# same server says so, and a machine the panel refused as a copy of another gets its own identity.
second_install_check() {
  [ "$IMPORT_ONLY" != "1" ] && [ "${DEPLO_REINSTALL:-}" != "1" ] && [ -e "$AGENT_DATA/agent.crt" ] || return 0
  if [ -e "$AGENT_DATA/identity-in-use" ]; then
    ok "This machine is a copy of another server" "it gets its own identity"
  else
    pf_fail "This machine is already connected to Deplo as a server." \
      "Installing a new server here disconnects that one. To reinstall its agent, use Reinstall on that server's page in Deplo. If this machine is a copy of another server, re-run with --force."
  fi
}
second_install_check

blank
if [ "$PF_FAIL" -gt 0 ]; then
  err "Preflight found $PF_FAIL blocking $(plural "$PF_FAIL" problem) and $PF_WARN $(plural "$PF_WARN" warning)."
  if [ "$CHECK_ONLY" != true ] && [ "$FORCE" != true ]; then
    note "Fix them and re-run, or pass --force to install the agent anyway."
    exit 1
  fi
elif [ "$PF_WARN" -gt 0 ]; then
  warn "Preflight passed with $PF_WARN $(plural "$PF_WARN" warning)."
else
  ok "Preflight passed."
fi
if [ "$CHECK_ONLY" = true ]; then
  blank
  note "Nothing was changed. Re-run without --check to install the agent."
  exit $([ "$PF_FAIL" -gt 0 ] && echo 1 || echo 0)
fi

# ==============================================================================
# 1. Docker
# ==============================================================================
phase "Docker"

docker_version() { docker --version 2>/dev/null | awk '{print $3}' | tr -d , || true; }

# The script get.docker.com serves, at one reviewed commit of docker/docker-install: move both lines together.
DOCKER_INSTALL_SHA256="77f623a9f23857ebc45a50e37696fc406e3a60bda4ef17399444f792ecf8895d"
fetch_docker_install() {
  curl -fsSL --retry 3 -o "$1" https://raw.githubusercontent.com/docker/docker-install/6937af6a110f3e5935f3116242eb079505cd56f0/install.sh &&
    echo "$DOCKER_INSTALL_SHA256  $1" | sha256sum -c -
}

# Docker, on a host that has none.
ensure_docker() {
  if command -v docker >/dev/null 2>&1; then
    ok "Docker already installed ($(docker_version))"
    return 0
  fi
  spin_start "Installing Docker"
  local script; script="$(mktemp)"
  if fetch_docker_install "$script" </dev/null >&9 2>&9 && sh "$script" </dev/null >&9 2>&9; then
    rm -f "$script"
    systemctl enable --now docker >&9 2>&9 || true
    spin_ok "Docker installed ($(docker_version))"
  else
    rm -f "$script"
    spin_err "Docker installation failed"
    note "Transcript: $UI_LOG"
    exit 1
  fi
}

if [ "$STORAGE_ONLY" = "1" ]; then
  skip "Storage-only server: skipping Docker"
elif [ "$IMPORT_ONLY" = "1" ]; then
  # Docker has to be here already - this is the other platform's host, and its
  # volumes are what we came to read. Installing it would be changing a machine we
  # are only borrowing.
  ok "Migration source: using the Docker already on this host"
else
  ensure_docker
fi

# 1a. git --------------------------------------------------------------------
# The agent clones repositories with the HOST's git. Without it every app that
# deploys from a repo fails with `exec: "git": executable file not found`, and the
# only way out would be an SSH session - which is the thing Deplo exists to avoid.
ensure_git() {
  command -v git >/dev/null 2>&1 && { ok "git already installed"; return; }
  spin_start "Installing git"
  # `|| true`: a package manager that refuses is a warning below, never the end of
  # an install that has already put Docker on this machine.
  {
    if command -v apt-get >/dev/null 2>&1; then
      DEBIAN_FRONTEND=noninteractive apt-get update -qq \
        && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq git
    elif command -v dnf >/dev/null 2>&1; then dnf install -y -q git
    elif command -v yum >/dev/null 2>&1; then yum install -y -q git
    elif command -v zypper >/dev/null 2>&1; then zypper --non-interactive install -y git
    elif command -v pacman >/dev/null 2>&1; then pacman -Sy --noconfirm git
    elif command -v apk >/dev/null 2>&1; then apk add --no-cache git
    fi
  } >&9 2>&9 </dev/null || true
  if command -v git >/dev/null 2>&1; then
    spin_ok "git installed"
  else
    spin_warn "Could not install git"
    note "Apps that deploy from a repository will not build until it is there."
  fi
}

# The agent hands git a private repo's token through GIT_CONFIG_COUNT, which git
# only reads from 2.31 on (Debian 11 ships 2.30): older clones go out anonymous.
git_too_old() {
  local v
  v="$(git --version 2>/dev/null | sed -n 's/^git version \([0-9]*\)\.\([0-9]*\).*/\1 \2/p')"
  [ -n "$v" ] || return 1
  set -- $v
  [ "$1" -lt 2 ] || { [ "$1" -eq 2 ] && [ "$2" -lt 31 ]; }
}

# A migration source only reads volumes, and a storage-only host only holds
# backups: neither ever builds anything, so neither is worth changing for git.
if [ "$STORAGE_ONLY" != "1" ] && [ "$IMPORT_ONLY" != "1" ]; then
  ensure_git
  if git_too_old; then
    warn "git $(git --version | awk '{print $3}') is too old for private repositories"
    note "Apps from a private repository will not build until git is 2.31 or newer."
    note "Debian 12 and Ubuntu 22.04 ship a recent enough one."
  fi
fi

# 1b. Docker address pools ---------------------------------------------------
# Docker's default pools allow ~31 networks and Deplo burns one PER APP, so an
# untouched host dies on its 32nd deploy. Must run before any network exists:
# only a full daemon restart loads new pools.
#   1. NEVER hardcode the whole of the 10 range - it swallows the host's own
#      LAN/VPN and dockerd then refuses to start. Pick a /13 overlapping NO route.
#   2. NEVER clobber the operator's daemon.json: an existing pool or log setting wins.

# Is the /13 at 10.<$1>.0.0 (second octets $1..$1+7) clear of every 10.x route on
# this host? Pure awk - no python, jq or ipcalc required on the target.
pool_candidate_is_free() {
  printf '%s\n' "$2" | awk -v start="$1" '
    BEGIN { end = start + 7; free = 1 }
    $0 != "" {
      split($0, cidr, "/")
      prefix = (cidr[2] == "") ? 32 : cidr[2] + 0
      split(cidr[1], oct, ".")
      if (oct[1] + 0 != 10) next
      if (prefix <= 8) { free = 0; exit }        # this route owns all of 10/8
      if (prefix >= 16) { lo = oct[2] + 0; hi = lo }
      else {
        span = 1
        for (k = prefix; k < 16; k++) span *= 2  # 2^(16-prefix) second octets
        lo = int((oct[2] + 0) / span) * span
        hi = lo + span - 1
      }
      if (lo <= end && hi >= start) { free = 0; exit }
    }
    END { exit (free ? 0 : 1) }
  '
}

configure_docker_address_pools() {
  CFG=/etc/docker/daemon.json
  SIZE=24

  if [ -f "$CFG" ] && grep -q '"default-address-pools"' "$CFG" 2>/dev/null; then
    ok "Docker address pools already configured, leaving them untouched"
    return 0
  fi

  ROUTES="$(ip -4 route 2>/dev/null | awk '{print $1}' | grep -E '^10\.' || true)"
  BASE=""
  for cand in 200 208 216 224 232 240 248 192; do
    if pool_candidate_is_free "$cand" "$ROUTES"; then
      BASE="10.${cand}.0.0/13"
      break
    fi
  done
  if [ -z "$BASE" ]; then
    err "Every candidate address pool overlaps a route on this host, NOT touching Docker."
    err "This server is capped at ~31 apps until you set default-address-pools in $CFG yourself."
    return 0
  fi

  TMP="$(mktemp)"
  if [ ! -f "$CFG" ]; then
    printf '{\n  "default-address-pools": [\n    { "base": "%s", "size": %s }\n  ],\n  "log-driver": "local",\n  "log-opts": { "max-size": "20m", "max-file": "5" }\n}\n' \
      "$BASE" "$SIZE" > "$TMP"
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c 'import json,sys
cfg, base, size = sys.argv[1], sys.argv[2], int(sys.argv[3])
with open(cfg) as f: d = json.load(f)
d["default-address-pools"] = [{"base": base, "size": size}]
if "log-driver" not in d and "log-opts" not in d:
    d["log-driver"], d["log-opts"] = "local", {"max-size": "20m", "max-file": "5"}
sys.stdout.write(json.dumps(d, indent=2) + "\n")' "$CFG" "$BASE" "$SIZE" > "$TMP" 2>/dev/null || {
      err "Could not parse $CFG as JSON, leaving it untouched."
      err "Add manually: \"default-address-pools\": [{\"base\": \"$BASE\", \"size\": $SIZE}]"
      rm -f "$TMP"; return 0
    }
  elif command -v jq >/dev/null 2>&1; then
    jq --arg b "$BASE" --argjson s "$SIZE" \
      '.["default-address-pools"] = [{base: $b, size: $s}]
       | if has("log-driver") or has("log-opts") then .
         else . + {"log-driver": "local", "log-opts": {"max-size": "20m", "max-file": "5"}} end' "$CFG" > "$TMP" 2>/dev/null || {
      err "Could not parse $CFG as JSON, leaving it untouched."
      err "Add manually: \"default-address-pools\": [{\"base\": \"$BASE\", \"size\": $SIZE}]"
      rm -f "$TMP"; return 0
    }
  else
    err "$CFG exists and neither python3 nor jq is available to merge into it safely."
    err "Add manually: \"default-address-pools\": [{\"base\": \"$BASE\", \"size\": $SIZE}]"
    rm -f "$TMP"; return 0
  fi

  # Never hand dockerd a config it will reject: it would fail to come back up.
  if command -v dockerd >/dev/null 2>&1 \
     && ! dockerd --validate --config-file="$TMP" >&9 2>&9; then
    err "The generated Docker config failed validation, leaving $CFG untouched."
    rm -f "$TMP"; return 0
  fi

  RUNNING="$(docker ps -q 2>/dev/null | wc -l | tr -d ' ' || true)"
  [ -f "$CFG" ] && cp "$CFG" "$CFG.deplo-bak"
  mkdir -p /etc/docker
  install -m 0644 "$TMP" "$CFG"
  rm -f "$TMP"

  # An installer must NEVER bounce someone's running apps. Pools apply at the next
  # daemon restart; until the operator picks a window, this host keeps its ceiling.
  if [ "${RUNNING:-0}" -gt 0 ]; then
    ok "Address pool $BASE written to $CFG"
    err "Docker is running $RUNNING container(s), so it was NOT restarted."
    err "Apply it in a maintenance window: systemctl restart docker"
    return 0
  fi

  step "Applying Docker address pool $BASE (a /$SIZE per network)..."
  systemctl restart docker >&9 2>&9 || true
  i=0
  until docker info >/dev/null 2>&1; do
    i=$((i + 1)); [ "$i" -ge 15 ] && break
    sleep 1
  done
  if docker info >/dev/null 2>&1; then
    ok "Docker address pool: $BASE, a /$SIZE per app (thousands of apps, not 31)"
  else
    err "Docker did not come back after the address-pool change - rolling back."
    if [ -f "$CFG.deplo-bak" ]; then mv "$CFG.deplo-bak" "$CFG"; else rm -f "$CFG"; fi
    systemctl restart docker >&9 2>&9 || true
    if docker info >/dev/null 2>&1; then
      err "Rolled back - Docker is up again, with the default ~31-network ceiling."
    else
      err "Docker is STILL down. Inspect: journalctl -u docker -n 50"
    fi
  fi
}

if [ "$STORAGE_ONLY" = "1" ]; then
  skip "Storage-only server: skipping Docker address pools"
elif [ "$IMPORT_ONLY" = "1" ]; then
  # The one step that would MODIFY the host: it writes /etc/docker/daemon.json and
  # restarts the daemon when nothing is running. Deplo deploys nothing here, so
  # the ceiling this raises is irrelevant - and the change is one the uninstall
  # could never take back.
  skip "Migration source: leaving this host's Docker configuration alone"
else
  configure_docker_address_pools
  configure_docker_ipv6
  ensure_clat
fi

# Hosting profile (DEP-287): customers' container users stay apart from the host's, and no
# process in a container gains privileges. Set by --hosting or DEPLO_HOSTING=1.
# https://deplo.build/docs/hosting/server-security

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

if [ "${HOSTING:-0}" = 1 ] && [ "$STORAGE_ONLY" != 1 ] && [ "$IMPORT_ONLY" != 1 ]; then
  apply_hosting_docker warn
fi

# ==============================================================================
# 2. Agent binary (checksum-verified before it ever runs, P2)
# ==============================================================================
phase "Agent"

# Pick the release asset for this host's architecture. The release publishes
# linux/amd64 and linux/arm64; anything else has no binary and we stop early.
case "$(uname -m)" in
  x86_64|amd64)        AGENT_BIN_URL="$AGENT_URL_AMD64"; AGENT_SHA256="$AGENT_SHA256_AMD64" ;;
  aarch64|arm64)       AGENT_BIN_URL="$AGENT_URL_ARM64"; AGENT_SHA256="$AGENT_SHA256_ARM64" ;;
  *)
    err "Unsupported architecture '$(uname -m)' - the Deplo agent ships linux/amd64 and linux/arm64 only."
    exit 1
    ;;
esac
if [ -z "$AGENT_BIN_URL" ] || [ -z "$AGENT_SHA256" ]; then
  err "The latest agent release has no binary for this architecture ($(uname -m))."
  note "Pick a host with linux/amd64 or linux/arm64, or wait for a release that includes it."
  exit 1
fi

spin_start "Downloading the Deplo agent v$AGENT_VERSION ($(uname -m))"
TMP="$(mktemp)"
curl -fsSL "$AGENT_BIN_URL" -o "$TMP" </dev/null 2>&9
GOT="$(sha256sum "$TMP" | awk '{print $1}')"
if [ "$GOT" != "$AGENT_SHA256" ]; then
  rm -f "$TMP"
  spin_err "Agent binary checksum mismatch"
  note "Expected $AGENT_SHA256"
  note "Got      $GOT"
  note "Refusing to run an unverified binary."
  exit 1
fi
install -m 0755 "$TMP" "$AGENT_BIN"
rm -f "$TMP"
spin_ok "Agent v$AGENT_VERSION installed" "checksum verified"

# 3. Data dir --------------------------------------------------------------
mkdir -p "$AGENT_DATA"
chmod 700 "$AGENT_DATA"

# A reinstall means a fresh bootstrap, but the agent skips it while old mTLS materials are on
# disk and would serve a certificate the panel no longer pins. Clear them, the link state they
# belonged to, and the network key and leader state: a copy must not speak as the server it was copied from.
clear_old_materials() {
  if [ -e "$AGENT_DATA/agent.crt" ] || [ -e "$AGENT_DATA/agent.key" ] || [ -e "$AGENT_DATA/ca.crt" ]; then
    step "Existing agent materials found - clearing them for a fresh bootstrap"
    systemctl stop deplo-agent >&9 2>&9 || true
    rm -f "$AGENT_DATA/agent.crt" "$AGENT_DATA/agent.key" "$AGENT_DATA/ca.crt" \
      "$AGENT_DATA/link-addresses.json" "$AGENT_DATA/no-listener" "$AGENT_DATA/identity-in-use" \
      "$AGENT_DATA/cluster-mesh.json"
    rm -rf "$AGENT_DATA/cluster/leader"
    ok "Old materials cleared" "the agent will re-provision with the new token"
  fi
}
clear_old_materials

# 3a-bis. The platform's `deplo` network -------------------------------------
# NOT where apps go - since ADR-0028 each Environment owns its own network and the
# agent creates that one itself, on both Deploy and Reroute. This is the network
# TRAEFIK sits on, declared `external: true` in the stack written below, so it has
# to exist before the proxy comes up. It used to be created only inside the Traefik
# branch, and a host that already runs a reverse proxy (which is every host anyone
# MIGRATES from) skips that branch and never got one.
if [ "$IMPORT_ONLY" = "1" ]; then
  skip "Migration source: skipping the 'deplo' network (no proxy is installed here)"
else
  # shellcheck disable=SC2046
  docker network inspect deplo >/dev/null 2>&1 || docker network create $(ipv6_net_flag) deplo >&9 2>&9 || true
  ensure_networks_ipv6
fi

# ==============================================================================
# 3b. Traefik reverse proxy (idempotent)
# ==============================================================================
# Deplo's deploys emit `traefik.*` labels and join their Environment's network, but
# something must READ those labels and route traffic - that is Traefik, which the
# agent connects to each of those networks as it creates them. The master
# host runs it; a remote needs its own. Install it here, but never fight for the
# box: skip if a Traefik is already running (idempotent re-runs, or the operator's
# own proxy), and only claim :80/:443 if they are free, otherwise warn and let
# the operator wire their existing proxy to the `deplo` network.
phase "Reverse proxy"

# The proxy stack every host runs, for the caller to write; $1 holds acme.json on the host.
# The panel's own blocks come in TRAEFIK_*, empty on a server; no ACME_EMAIL, no contact.
# container_name is how the agent knows OUR proxy: without it the panel's settings go read-only.
traefik_compose() {
# traefik:v3.7, not v3.3: Docker Engine 29 raised the minimum API to 1.40, which Traefik <=3.3 cannot negotiate.
cat <<YAML
services:
  traefik:
    image: traefik:v3.7.20
    container_name: deplo-traefik
${TRAEFIK_USERNS:-}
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
${TRAEFIK_FILE_PROVIDER:-}
${TRAEFIK_ACCESS_LOG:-}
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
${ACME_EMAIL:+      - --certificatesresolvers.letsencrypt.acme.email=$ACME_EMAIL}
      - --certificatesresolvers.letsencrypt.acme.storage=/acme/acme.json
      - --certificatesresolvers.letsencrypt.acme.keytype=EC256
    ports:
      - "${PROXY_BIND:-}${HTTP_PORT:-80}:80"
      - "${PROXY_BIND:-}${HTTPS_PORT:-443}:443"
    volumes:
      - $1:/acme
${TRAEFIK_ACCESS_LOG_MOUNT:-}
${TRAEFIK_CERT_MOUNT:-}
    networks:
      - deplo
      - deplo-socket
${TRAEFIK_CONFIG_MOUNT:-}
  # Traefik reads the container labels it routes on THROUGH this, instead of
  # holding /var/run/docker.sock itself. A \`:ro\` mount would not have helped:
  # read-only is about the socket FILE, while the API behind it stays complete,
  # so any code execution inside the internet-facing proxy is root on the host.
  # This filter is the actual boundary - GET-only (POST=0), and only the four
  # endpoints the docker provider reads.
  deplo-socket-proxy:
    image: tecnativa/docker-socket-proxy:v0.5.0
${TRAEFIK_USERNS:-}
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
${TRAEFIK_PANEL_CONFIG:-}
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
}

TRAEFIK_DIR="$AGENT_DATA/traefik"
if [ "$STORAGE_ONLY" = "1" ]; then
  skip "Storage-only server: skipping Traefik (nothing is routed here)"
elif [ "$BUILD_ONLY" = "1" ]; then
  skip "Build-only server: skipping Traefik (it builds images, it routes nothing)"
elif [ "$IMPORT_ONLY" = "1" ]; then
  skip "Migration source: skipping Traefik (this host has its own, and it is not ours)"
elif [[ "$(docker ps --filter status=running --format '{{.Image}} {{.Names}}' 2>/dev/null || true)" == *[Tt]raefik* ]]; then
  ok "Traefik already running, leaving it untouched"
else
  # Is anything already bound to 80 or 443? (ss if present, else netstat, else
  # a best-effort docker port check.) If so, don't try to bind them.
  PORTS_FREE=true
  LISTENING=""
  if command -v ss >/dev/null 2>&1; then
    LISTENING="$(ss -ltn 2>/dev/null || true)"
  elif command -v netstat >/dev/null 2>&1; then
    LISTENING="$(netstat -ltn 2>/dev/null || true)"
  fi
  [[ $LISTENING =~ [.:](80|443)([[:space:]]|$) ]] && PORTS_FREE=false
  if [ "$PORTS_FREE" != true ]; then
    warn "Ports 80/443 are already in use on this host, NOT installing Traefik."
    note "Apps deployed here are not routed until a reverse proxy on the shared 'deplo'"
    note "network handles their traefik.* labels. Point your existing proxy at that"
    note "network, or free 80/443 and re-run."
  else
    mkdir -p "$TRAEFIK_DIR/acme"
    touch "$TRAEFIK_DIR/acme/acme.json"
    chmod 600 "$TRAEFIK_DIR/acme/acme.json"
    [ "${HOSTING:-0}" = 1 ] && hosting_traefik_blocks "$TRAEFIK_DIR"
    # ACME is HTTP-01, same as the panel's host: it issues certificates for apps deployed
    # here whose domains resolve to this host. The acme dir persists them.
    traefik_compose "$TRAEFIK_DIR/acme" | sed '/^$/d' > "$TRAEFIK_DIR/docker-compose.yml"
    spin_start "Installing Traefik reverse proxy"
    if docker compose -f "$TRAEFIK_DIR/docker-compose.yml" up -d >&9 2>&9 </dev/null \
       || docker-compose -f "$TRAEFIK_DIR/docker-compose.yml" up -d >&9 2>&9 </dev/null; then
      spin_ok "Traefik running" "deplo-traefik, ports 80/443"
    else
      spin_warn "Traefik failed to start"
      note "Apps deployed here will not be routed until it is. Inspect:"
      note "docker compose -f $TRAEFIK_DIR/docker-compose.yml logs"
    fi
  fi
fi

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

# ==============================================================================
# 5. Summary
# ==============================================================================
AGENT_STATE="starting"
systemctl is-active --quiet deplo-agent && AGENT_STATE="running"

print_summary() {
  local agent
  agent="$(agent_version_label), $AGENT_STATE"
  card_open "This host is a Deplo $HOST_ROLE"
  card_kv "Agent" "$agent"
  card_kv "Panel" "$URL"
  card_kv "State" "$AGENT_DATA"
  card_kv "Logs" "journalctl -u deplo-agent -f"
  card_close

  if [ "$AGENT_STATE" != running ]; then
    err "The agent service is not running."
    note "Inspect: journalctl -u deplo-agent -n 50"
  elif [ "$PROVISIONED" = true ]; then
    ok "The agent enrolled with $URL."
  else
    note "The agent is still calling home to $URL. Watch the dashboard - it will"
    note "switch to 'online' shortly, or say why in journalctl -u deplo-agent."
  fi
  printf '\n'
}
print_summary
