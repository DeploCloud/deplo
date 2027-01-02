#!/usr/bin/env bash
# Generated from scripts/install/: edit the parts there, then run `bun run gen:installers`.
#
# Deplo installer / updater
#
#   curl -fsSL https://raw.githubusercontent.com/DeploCloud/deplo/main/install.sh | bash
#
# The dashboard is ALWAYS served over HTTPS by Traefik, on a real hostname, and
# the installer never asks for one: it generates deplo-<hex>.deplo.site, which
# resolves to this server with no DNS to set up. Your own domain is opt-in, on
# the command line. Port 3000 is published on 127.0.0.1 only, so the way back in
# when the proxy itself is what broke is an SSH tunnel, never the open internet.
#   curl -fsSL .../install.sh | DEPLO_DOMAIN=deplo.example.com ACME_EMAIL=you@example.com bash
#
# Flags (after `bash -s --`, or on a downloaded copy):
#   --check          run the preflight and exit, changing nothing
#   --domain <d>     serve the dashboard on this domain over HTTPS
#   --email <e>      Let's Encrypt contact address (default admin@<domain>)
#   --version <v>    install this Deplo version instead of `latest`
#   --ipv4 | --ipv6  serve on this kind of address (default: IPv4 when the
#                    server has one; an IPv6-only server is set up for IPv6)
#   --yes            take every default (the takeover question is never one)
#   --force          continue even if the preflight failed
#   --plain          ASCII output, no colour, no spinners
#   --no-color       colour off, keep the rest
#   --quiet          only warnings, errors and the summary
#   --log-file <p>   transcript location (default /var/log/deplo-install.log)
#   --help
#
# Re-running on a machine that already has Deplo updates it in place: it takes a
# pre-update dump of the panel's database first, and rolls the image back if the
# new version does not answer. Secrets are never rotated.
#
# On a machine that already runs Dokploy or Coolify the install is a TAKEOVER, or
# it is nothing: two panels cannot share 80 and 443. Deplo installs on temporary
# ports, the migration happens in the browser, and a systemd unit this script
# leaves behind (deplo-takeover.service, this script with --takeover-worker) takes
# the ports when the operator says so. Set DEPLO_TAKEOVER=dokploy|coolify to
# consent without being asked; --yes deliberately does not.
set -Eeuo pipefail

DEPLO_DIR="/opt/deplo"
ENV_FILE="$DEPLO_DIR/.env"
STATE_FILE="$DEPLO_DIR/.install-state"
# Read by the panel as data/refused-update. KEEP IN SYNC with lib/data/update-stops/refused.ts.
REFUSED_NOTE="$DEPLO_DIR/data/refused-update"
leave_refused_note() {
  local version="${DEPLO_VERSION:-}"
  case "$version" in [0-9]*) ;; *) version="" ;; esac
  mkdir -p "$(dirname "$REFUSED_NOTE")"
  printf 'version=%s\nreason=%s\nat=%s\nstep=%s\n' "$version" "$(printf '%s' "$1" | head -n1 | cut -c1-300)" \
    "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "${UPDATE_STEP:-}" >"$REFUSED_NOTE"
  chmod 644 "$REFUSED_NOTE"
  REFUSED_LEFT=1
}
# Where an update is, for the Updates tab. KEEP IN SYNC with lib/data/update-stops/step.ts.
STEP_NOTE="$DEPLO_DIR/data/update-step"
update_step() {
  [ "${MODE:-}" = update ] && [ "${CHECK_ONLY:-}" != true ] || return 0
  UPDATE_STEP="$1"
  { printf 'step=%s\nat=%s\n' "$1" "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" >"$STEP_NOTE.new" &&
    chmod 644 "$STEP_NOTE.new" && mv -f "$STEP_NOTE.new" "$STEP_NOTE"; } 2>/dev/null || true
}
# An update that stopped before the new version ran: the Updates tab says why.
ui_on_exit() {
  if [ "$1" != 0 ] && [ "${MODE:-}" = update ] && [ "${CHECK_ONLY:-}" != true ] && [ "${REFUSED_LEFT:-0}" != 1 ]; then
    leave_refused_note "${FIRST_ERR:-The update stopped before the new version ran.}" || true
  fi
}
INSTALLER_URL="https://raw.githubusercontent.com/DeploCloud/deplo/main/install.sh"
BACKUP_DIR="$DEPLO_DIR/backups"
TRAEFIK_COMPOSE="$DEPLO_DIR/traefik/docker-compose.yml"
CERT_DIR="$DEPLO_DIR/traefik/certs"
DEFAULT_CERT_PEM="$CERT_DIR/default.pem"
DEFAULT_CERT_KEY="$CERT_DIR/default-key.pem"

UI_LOG="${DEPLO_LOG_FILE:-/var/log/deplo-install.log}"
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

usage() {
  ui_title "Deplo Installer"
  printf ' %bUsage%b\n' "$C_B" "$C_OFF"
  printf '   curl -fsSL https://raw.githubusercontent.com/DeploCloud/deplo/main/install.sh | bash\n\n'
  printf ' %bFlags%b\n' "$C_B" "$C_OFF"
  printf '   --check          run the preflight and exit, changing nothing\n'
  printf '   --domain <d>     serve the dashboard on this domain over HTTPS\n'
  printf '   --email <e>      Let'"'"'s Encrypt contact address\n'
  printf '   --version <v>    install this Deplo version instead of latest\n'
  printf '   --ipv4 | --ipv6  serve on this kind of address (default: IPv4 when there is one)\n'
  printf '   --owner-email <e>     create the owner account with a temporary password\n'
  printf '   --owner-password <p>  that password; the owner replaces it at first sign-in\n'
  printf '                         (DEPLO_OWNER_PASSWORD keeps it out of the process list)\n'
  printf '   --origin        install Deplo with Origin, to host customers (once, at the first install)\n'
  printf '   --no-userns-remap  with --origin: accept a server that cannot keep container users apart\n'
  printf '   --yes            take every default\n'
  printf '   --force          continue even if the preflight failed\n'
  printf '   --plain          ASCII output, no colour, no spinners\n'
  printf '   --no-color       colour off, keep the rest\n'
  printf '   --quiet          only warnings, errors and the summary\n'
  printf '   --log-file <p>   transcript location\n'
  printf '   --help\n\n'
  printf ' %bEnvironment%b  DEPLO_DOMAIN, ACME_EMAIL, DEPLO_VERSION, DEPLO_IP_FAMILY=ipv4|ipv6,\n' "$C_B" "$C_OFF"
  printf '               DEPLO_NAT64_DNS=<resolvers> (an IPv6-only server: your own DNS64),\n'
  printf '               DEPLO_SKIP_NET_CHECKS=1 (no outbound probes, no public-IP lookup),\n'
  printf '               DEPLO_TRACE=0 (transcript without the command trace),\n'
  printf '               DEPLO_IMAGE=<ref> (an image already on the host, no pull),\n'
  printf '               DEPLO_TAKEOVER=dokploy|coolify (replace that panel without being asked)\n\n'
}

# --- flags --------------------------------------------------------------------
CHECK_ONLY=false
ASSUME_YES=false
FORCE=false
WANT_HELP=false
OWNER_EMAIL=""
OWNER_PASSWORD="${DEPLO_OWNER_PASSWORD:-}"
IP_FAMILY="${DEPLO_IP_FAMILY:-}"
# The background half of a takeover, run by deplo-takeover.service: same script,
# same steps, and at the end it waits for the dashboard instead of a person.
TAKEOVER_WORKER=false
DEPLO_ORIGIN="${DEPLO_ORIGIN:-0}"
NO_USERNS_REMAP="${DEPLO_NO_USERNS_REMAP:-0}"
# Kept verbatim for the sudo re-exec below, which happens after they are consumed.
ORIG_ARGS=("$@")
while [ $# -gt 0 ]; do
  case "$1" in
    --owner-email | --owner-password | --domain | --email | --version | --log-file)
      [ $# -ge 2 ] || { ui_init; err "$1 needs a value."; exit 1; } ;;
  esac
  case "$1" in
    --check)     CHECK_ONLY=true ;;
    --yes|-y)    ASSUME_YES=true ;;
    --force)     FORCE=true ;;
    --owner-email)    OWNER_EMAIL="${2:-}"; shift ;;
    --owner-password) OWNER_PASSWORD="${2:-}"; shift ;;
    --plain)     UI_FORCE_PLAIN=1 ;;
    --no-color)  UI_FORCE_NOCOLOR=1 ;;
    --quiet|-q)  UI_QUIET=1 ;;
    --domain)    DEPLO_DOMAIN="${2:-}"; shift ;;
    --email)     ACME_EMAIL="${2:-}"; shift ;;
    --version)   DEPLO_VERSION="${2:-}"; shift ;;
    --ipv4)      IP_FAMILY=ipv4 ;;
    --ipv6)      IP_FAMILY=ipv6 ;;
    --log-file)  UI_LOG="${2:-}"; shift ;;
    --takeover-worker) TAKEOVER_WORKER=true; ASSUME_YES=true ;;
    --origin)   DEPLO_ORIGIN=1 ;;
    --no-userns-remap) NO_USERNS_REMAP=1 ;;
    --help|-h)   WANT_HELP=true ;;
    *)
      ui_init
      err "Unknown flag '$1'. Run with --help."
      exit 1
      ;;
  esac
  shift
done

# The transcript records the arguments, never the password among them; a re-run gets it from the environment.
LOG_ARGS=(); RERUN_ARGS=(); prev=""
for a in ${ORIG_ARGS[@]+"${ORIG_ARGS[@]}"}; do
  if [ "$prev" = --owner-password ]; then LOG_ARGS+=("<hidden>"); else LOG_ARGS+=("$a"); fi
  [ "$prev" = --owner-password ] || [ "$a" = --owner-password ] || RERUN_ARGS+=("$a")
  prev="$a"
done
ui_init ${LOG_ARGS[@]+"${LOG_ARGS[@]}"}

# Checked before anything installs: a provider's typo must not leave a half-done box.
trace_off
OWNER_ERR=""
if [ -n "$OWNER_EMAIL" ] || [ -n "$OWNER_PASSWORD" ]; then
  if [ -z "$OWNER_EMAIL" ] || [ -z "$OWNER_PASSWORD" ]; then
    OWNER_ERR="--owner-email and --owner-password go together."
  elif [[ "$OWNER_EMAIL" != ?*@?* ]]; then
    OWNER_ERR="--owner-email needs an email address."
  elif [ "${#OWNER_PASSWORD}" -lt 8 ]; then
    OWNER_ERR="--owner-password needs at least 8 characters."
  fi
fi
trace_on
if [ -n "$OWNER_ERR" ]; then err "$OWNER_ERR"; exit 1; fi

trap 'ui_cleanup' EXIT
trap 'spin_kill; printf "\n"; exit 130' INT
trap 'on_err $LINENO' ERR

# `--version v0.9.3` and `--version 0.9.3` are the same request; the image tag is
# the one without the prefix.
DEPLO_VERSION="${DEPLO_VERSION:-latest}"
DEPLO_VERSION="${DEPLO_VERSION#v}"

# No domain is the common case, and `set -u` makes every later bare read of an
# unset one fatal - the empty string is what the rest of the script branches on.
DEPLO_DOMAIN="${DEPLO_DOMAIN:-}"

$WANT_HELP && { usage; exit 0; }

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

# --- the platform already on this machine --------------------------------------
# Deplo cannot share ports 80 and 443 with another panel, so on a machine that has
# one the install is a TAKEOVER or it is nothing. Only these two are migratable;
# anything else holding the ports is still a hard stop.
# A RUNNING control-plane container is the evidence, never a directory: a box that
# once had Dokploy keeps /etc/dokploy forever, and one measured here was reported
# as a Dokploy machine while Coolify was the thing actually holding the ports.
# Dokploy runs its panel as a swarm task (`dokploy.1.<id>`), hence the anchors.
detect_foreign_platform() {
  local names
  names="$(docker ps --format '{{.Names}}' 2>/dev/null || true)"
  if printf '%s\n' "$names" | grep -qE '^dokploy(-traefik$|-postgres\.|\.)'; then
    printf 'dokploy'; return 0
  fi
  if printf '%s\n' "$names" | grep -qE '^coolify(-proxy|-db|-realtime)?$'; then
    printf 'coolify'; return 0
  fi
  printf ''
}

platform_label() {
  case "$1" in dokploy) printf 'Dokploy' ;; coolify) printf 'Coolify' ;; *) printf '%s' "$1" ;; esac
}

# Its Traefik's certificate store, inherited at the cutover so the domains that
# already point here keep answering HTTPS without asking Let's Encrypt again.
platform_acme_file() {
  case "$1" in
    dokploy) printf '/etc/dokploy/traefik/dynamic/acme.json' ;;
    coolify) printf '/data/coolify/proxy/acme.json' ;;
    *) printf '' ;;
  esac
}

# The first of these that nothing is listening on. Empty when they are all taken.
first_free_port() {
  local p
  for p in "$@"; do
    port_in_use "$p" || { printf '%s' "$p"; return 0; }
  done
  printf ''
}

resolve_a() {
  local out=""
  if command -v getent >/dev/null 2>&1; then
    out="$(getent ahostsv4 "$1" 2>/dev/null | awk '{print $1}' | sort -u || true)"
  elif command -v dig >/dev/null 2>&1; then
    out="$(dig +short A "$1" 2>/dev/null | grep -E '^[0-9.]+$' || true)"
  elif command -v host >/dev/null 2>&1; then
    out="$(host -t A "$1" 2>/dev/null | awk '/has address/ {print $NF}' || true)"
  fi
  printf '%s' "$out"
}

# `ahostsv6` maps an IPv4-only name into ::ffff:, which is not an AAAA record.
resolve_aaaa() {
  local out=""
  if command -v getent >/dev/null 2>&1; then
    out="$(getent ahostsv6 "$1" 2>/dev/null | awk '$1 !~ /^::ffff:/ {print $1}' | sort -u || true)"
  elif command -v dig >/dev/null 2>&1; then
    out="$(dig +short AAAA "$1" 2>/dev/null | grep ':' || true)"
  elif command -v host >/dev/null 2>&1; then
    out="$(host -t AAAA "$1" 2>/dev/null | awk '/has IPv6 address/ {print $NF}' || true)"
  fi
  printf '%s' "$out"
}

# The records of the kind this install serves on.
resolve_target() { if [ "${IP_FAMILY:-ipv4}" = ipv6 ]; then resolve_aaaa "$1"; else resolve_a "$1"; fi; }

# Pure bash: busybox `sort -V` is not everywhere, and it ranks 1.2.0-canary.1 above 1.2.0.
# True when $1 is an older semver than $2.
semver_lt() {
  local a="${1#v}" b="${2#v}" ap="" bp="" i
  local ac="${a%%-*}" bc="${b%%-*}"
  [ "$ac" != "$a" ] && ap="${a#*-}"
  [ "$bc" != "$b" ] && bp="${b#*-}"
  local IFS=.
  local -a x=($ac) y=($bc)
  for i in 0 1 2; do
    if ((10#${x[i]:-0} < 10#${y[i]:-0})); then return 0; fi
    if ((10#${x[i]:-0} > 10#${y[i]:-0})); then return 1; fi
  done
  [ -n "$ap" ] || return 1
  [ -n "$bp" ] || return 0
  local -a p=($ap) q=($bp)
  for ((i = 0; i < ${#p[@]} || i < ${#q[@]}; i++)); do
    [ "$i" -lt "${#p[@]}" ] || return 0
    [ "$i" -lt "${#q[@]}" ] || return 1
    if [[ ${p[i]} =~ ^[0-9]+$ && ${q[i]} =~ ^[0-9]+$ ]]; then
      if ((10#${p[i]} < 10#${q[i]})); then return 0; fi
      if ((10#${p[i]} > 10#${q[i]})); then return 1; fi
    elif [[ ${p[i]} =~ ^[0-9]+$ ]]; then return 0
    elif [[ ${q[i]} =~ ^[0-9]+$ ]]; then return 1
    elif [[ ${p[i]} < ${q[i]} ]]; then return 0
    elif [[ ${p[i]} > ${q[i]} ]]; then return 1
    fi
  done
  return 1
}

# The newest of the versions on stdin, one per line.
newest_version() {
  local v best=""
  while IFS= read -r v; do
    case "$v" in v[0-9]* | [0-9]*) ;; *) continue ;; esac
    if [ -z "$best" ] || semver_lt "$best" "$v"; then best="$v"; fi
  done
  [ -n "$best" ] && printf '%s\n' "$best"
  return 0
}

# The panel's own canary switch (Settings > Deplo > Advanced), read where the
# pre-update dump reads the database.
canary_channel() {
  [ "$MODE" = update ] || return 1
  [ "$(docker exec deplo-postgres-1 psql -U deplo -d deplo -tAc \
    "select canary_releases from instance_settings where id='default'" </dev/null 2>/dev/null || true)" = t ]
}

installed_version() {
  local v
  v="$(state_get version || true)"
  [ -n "$v" ] || v="$(awk -F: '/^    image: ghcr.io\/deplocloud\/deplo:/ {print $NF}' "$DEPLO_DIR/docker-compose.yml" 2>/dev/null | head -n1 || true)"
  case "$v" in [0-9]*) printf '%s\n' "$v" ;; esac
  return 0
}

# `latest` is a Docker tag, not a version, and a header that reads "latest" tells
# nobody anything. Ask GitHub which release that currently is: the newest of all on
# the canary channel, stable otherwise. The release is published AFTER the image is
# pushed (see docker-image.yml), so a tag that answers here has an image behind it.
# An update never moves backwards: a canary panel is ahead of the newest stable.
resolve_version() {
  local tag current
  VERSION_UNKNOWN=false
  [ "${DEPLO_SKIP_NET_CHECKS:-0}" = 1 ] && return 0
  if canary_channel; then
    tag="$(curl -fsS --max-time 5 'https://api.github.com/repos/DeploCloud/deplo/releases?per_page=20' \
      </dev/null 2>&9 \
      | sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | newest_version || true)"
  else
    tag="$(curl -fsS --max-time 3 https://api.github.com/repos/DeploCloud/deplo/releases/latest \
      </dev/null 2>&9 \
      | sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n1 || true)"
  fi
  # The git tag carries a `v`, the image tag does not.
  case "$tag" in v[0-9]* | [0-9]*) DEPLO_VERSION="${tag#v}" ;; *) VERSION_UNKNOWN=true ;; esac
  current="$(installed_version)"
  if [ "$MODE" = update ] && [ -n "$current" ] \
    && { [ "$DEPLO_VERSION" = latest ] || semver_lt "$DEPLO_VERSION" "$current"; }; then
    DEPLO_VERSION="$current"
  fi
  return 0
}

# --- update stops (ADR-0041) --------------------------------------------------
# A release can require an update stop: an earlier release this instance has to
# install, and pass, before it updates past it.

# The panel's record of the stops it has passed, one per line, read where
# canary_channel reads. Empty before the first release that keeps one.
passed_stops() {
  local t
  t="$(docker exec deplo-postgres-1 psql -U deplo -d deplo -tAc \
    "select to_regclass('public.passed_update_stops')" </dev/null 2>&9)" || return 1
  [ -z "$t" ] || docker exec deplo-postgres-1 psql -U deplo -d deplo -tAc \
    "select version from passed_update_stops" </dev/null 2>&9
}

# Any record at or past the stop passes it. KEEP IN SYNC with `stopPassed` in lib/db/update-stops.ts.
# An unreadable database falls back to the installed version, so it never blocks
# the run that would repair it; the requiring release still checks the record.
stop_passed() {
  local v rows
  if ! rows="$(passed_stops)"; then
    v="$(installed_version)"
    [ -n "$v" ] && ! semver_lt "$v" "$1"
    return
  fi
  while IFS= read -r v; do
    [ -n "$v" ] && ! semver_lt "$v" "$1" && return 0
  done <<<"$rows"
  return 1
}

# The stop release $1 requires, read off its tag. Nothing when it names none or
# can't be read: a release that requires a stop also refuses to start without it.
required_stop() {
  curl -fsS --max-time 5 "https://raw.githubusercontent.com/DeploCloud/deplo/v$1/package.json" </dev/null 2>&9 \
    | sed -n 's/^ *"requiresStop": *"v\{0,1\}\([0-9][^"]*\)".*/\1/p' | head -n1 || true
}

# Whether release $1 declares itself an update stop, read off its tag.
release_is_stop() {
  [ "$(curl -fsS --max-time 5 "https://raw.githubusercontent.com/DeploCloud/deplo/v$1/package.json" </dev/null 2>&9 \
    | sed -n 's/^ *"updateStop": *\(true\|false\).*/\1/p' | head -n1 || true)" = true ]
}

# The stop's own installer installs it, the pairing its release shipped with.
# When that can't be fetched, this one does.
run_stop_installer() {
  local script="$DEPLO_DIR/.deplo-stop-install.sh"
  if curl -fsSL --max-time 30 "https://raw.githubusercontent.com/DeploCloud/deplo/v$1/install.sh" \
    -o "$script" </dev/null 2>&9; then
    chmod 700 "$script"
    export DEPLO_ROUTED_FROM="$DEPLO_VERSION"
    trace_off                    # the arguments may hold --owner-password
    exec bash "$script" ${ORIG_ARGS[@]+"${ORIG_ARGS[@]}"} --version "$1"
  fi
  DEPLO_VERSION="$1"
}

# Below a stop the requested version requires, explicit or resolved, this
# installs the stop instead and says why.
route_through_stops() {
  local goal="$DEPLO_VERSION" target="$DEPLO_VERSION" stop current hops=0
  { [ "$MODE" = update ] && [ -z "${DEPLO_ROUTED_FROM:-}" ]; } || return 0
  [ "${DEPLO_SKIP_NET_CHECKS:-0}" != 1 ] || return 0
  case "$goal" in [0-9]*) ;; *) return 0 ;; esac
  current="$(installed_version)"
  # KEEP IN SYNC with MAX_HOPS in lib/data/update-stops/decision.ts.
  while [ "$hops" -lt 8 ]; do
    stop="$(required_stop "$target")"
    { [ -n "$stop" ] && semver_lt "$stop" "$target" && ! stop_passed "$stop"; } || break
    # Installed but not passed, or skipped: going back to it is never the answer.
    # KEEP IN SYNC with both reasons in `decideUpdate` (lib/data/update-stops/decision.ts).
    if [ -n "$current" ] && ! semver_lt "$current" "$stop"; then
      if [ "$current" = "$stop" ] || release_is_stop "$current"; then
        err "Deplo v$goal becomes available once v$current has finished getting ready."
        note "Settings > Deplo > Updates shows what it is still waiting on."
      else
        err "Deplo v$goal has to come after v$stop, which this instance skipped."
      fi
      UI_ERR_SEEN=1
      exit 1
    fi
    target="$stop"; hops=$((hops + 1))
  done
  [ "$target" != "$goal" ] || return 0
  # KEEP IN SYNC with the route reason in `decideUpdate` and with `refusalReason` (lib/db/update-stops.ts).
  warn "Deplo v$goal has to come after v$target, so this update installs v$target first."
  note "Update again once v$target has finished getting ready."
  run_stop_installer "$target"
}

# Reachable means "an HTTP response came back", NOT "the status was a success".
# `curl -f` fails on any status >= 400, and https://ghcr.io/v2/ answers 401 to an
# anonymous caller by design (it is the registry ping), so -f reported every host
# on earth as having no egress. %{http_code} is 000 only when nothing answered at
# all - no DNS, no TCP, no TLS, or a timeout - which is the actual question.
can_reach() {
  local code
  code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 6 "$1" </dev/null 2>&9 || true)"
  ui_log "  reach $1 -> ${code:-none}"
  case "${code:-000}" in "" | 000) return 1 ;; *) return 0 ;; esac
}

state_set() {
  [ -d "$DEPLO_DIR" ] || return 0
  local tmp; tmp="$(mktemp)"
  { [ -f "$STATE_FILE" ] && grep -v "^$1=" "$STATE_FILE"; printf '%s=%s\n' "$1" "$2"; } >"$tmp" 2>/dev/null || true
  install -m 0600 "$tmp" "$STATE_FILE" 2>/dev/null || true
  rm -f "$tmp"
}
state_get() { [ -f "$STATE_FILE" ] || return 0; sed -n "s/^$1=//p" "$STATE_FILE" | tail -n1; }

# The half of a takeover that needs root on the host, kept alive by systemd so the
# terminal can close: it waits for the dashboard, takes the ports, removes the old
# panel, and is gone once the machine is Deplo's. Re-running this script by hand
# only ever (re)installs it - the cutover itself is never done from a terminal.
TAKEOVER_UNIT=/etc/systemd/system/deplo-takeover.service
TAKEOVER_POLL_S=5

takeover_unit_active() { systemctl is-active --quiet deplo-takeover 2>/dev/null; }

takeover_unit_install() {
  if [ ! -x "$DEPLO_DIR/install.sh" ]; then
    err "This script is not at $DEPLO_DIR/install.sh, so nothing can take the ports later."
    note "Download it there and re-run: curl -fsSL $INSTALLER_URL -o $DEPLO_DIR/install.sh"
    return 1
  fi
  cat > "$TAKEOVER_UNIT" <<EOF
[Unit]
Description=Deplo takeover - takes the ports when the dashboard says so
After=docker.service network-online.target
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
Type=simple
Environment=HOME=/root
ExecStart=$DEPLO_DIR/install.sh --takeover-worker --plain --quiet --log-file /var/log/deplo-takeover.log
Restart=on-failure
RestartSec=10

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload >&9 2>&9
  systemctl enable --now deplo-takeover >&9 2>&9
}

takeover_unit_remove() {
  [ -f "$TAKEOVER_UNIT" ] || return 0
  systemctl disable deplo-takeover >&9 2>&9 || true
  rm -f "$TAKEOVER_UNIT"
  systemctl daemon-reload >&9 2>&9 || true
}


# One question, on the terminal, never on the script's own stdin: this file may
# be arriving there over a pipe, and taking it away would truncate the install.
ask() {
  local prompt="$1" reply=""
  { [ "$ASSUME_YES" = true ] || [ "$CHECK_ONLY" = true ] || [ "$UI_QUIET" = 1 ] \
    || [ "$UI_TTY" != 1 ] || [ ! -r /dev/tty ]; } && return 1
  printf '  %b%s%b %s ' "$C_ACC" "$G_ARROW" "$C_OFF" "$prompt" >&2
  read -r reply </dev/tty || true
  printf '\n' >&2
  [ -n "$reply" ] || return 1
  printf '%s' "$reply"
}

# --- privileges ---------------------------------------------------------------
if [ "$(id -u)" -ne 0 ]; then
  # Only a script that exists as a FILE can be re-executed. Piped from curl there
  # is nothing to hand sudo, so that case falls through to the message below.
  if command -v sudo >/dev/null 2>&1 && [ -f "${BASH_SOURCE[0]:-}" ]; then
    step "Not running as root - re-running through sudo"
    trace_off
    DEPLO_OWNER_PASSWORD="$OWNER_PASSWORD" exec sudo -E bash "${BASH_SOURCE[0]}" ${RERUN_ARGS[@]+"${RERUN_ARGS[@]}"}
  fi
  ui_title "Deplo Installer"
  err "Deplo installs system services, so this has to run as root."
  note "Re-run it with sudo:"
  note "  curl -fsSL https://raw.githubusercontent.com/DeploCloud/deplo/main/install.sh | sudo bash"
  exit 1
fi

MODE="install"
[ -f "$ENV_FILE" ] && MODE="update"
# The secrets are written long before the panel first answers: a run after an interrupted
# install reuses them like an update, but there is no Deplo to update yet.
FIRST_INSTALL=false
{ [ "$MODE" = update ] && [ -n "$(state_get installed_at)" ]; } || FIRST_INSTALL=true

# The worker keeps the image the install chose: a re-run is an update, and an
# update in the middle of a takeover is not what anyone asked for.
if [ "$TAKEOVER_WORKER" = true ] && [ -z "${DEPLO_IMAGE:-}" ]; then
  DEPLO_IMAGE="$(state_get image || true)"
fi

# An image already on the host, for an air-gapped install or a registry mirror.
# Set it and the version lookup and the pull below are both skipped.
IMAGE_PINNED=false
if [ -n "${DEPLO_IMAGE:-}" ]; then
  IMAGE_PINNED=true
  VERSION_LABEL="$DEPLO_IMAGE"
else
  [ "$DEPLO_VERSION" = latest ] && resolve_version
  route_through_stops
  DEPLO_IMAGE="ghcr.io/deplocloud/deplo:${DEPLO_VERSION}"
  case "$DEPLO_VERSION" in latest) VERSION_LABEL="latest" ;; *) VERSION_LABEL="v$DEPLO_VERSION" ;; esac
fi

if [ "$CHECK_ONLY" = true ]; then
  ui_title "Deplo Preflight - $VERSION_LABEL" \
    "Checks whether this machine can run Deplo. Nothing here is changed."
elif [ "$FIRST_INSTALL" = true ] && [ "$MODE" = update ]; then
  ui_title "Deplo Installer - $VERSION_LABEL" \
    "Finishes the install that was interrupted. Nothing to configure."
elif [ "$MODE" = update ]; then
  ui_title "Deplo Updater - $VERSION_LABEL" \
    "Updates Deplo in place, in about a minute. Your apps keep running."
else
  ui_title "Deplo Installer - $VERSION_LABEL" \
    "Installs Deplo on this machine - Docker, HTTPS and the dashboard. Nothing to configure."
fi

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

# ==============================================================================
# 1. Docker
# ==============================================================================
# Origin profile (DEP-287): customers' container users stay apart from the host's, and no
# process in a container gains privileges. Set by --origin or DEPLO_ORIGIN=1.
# https://deplo.build/docs/origin/server-security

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
configure_docker_origin() {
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
    err "The Docker settings of Origin failed validation, leaving $CFG untouched."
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
    err "Apply the settings of Origin in a maintenance window: systemctl restart docker"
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
    err "Docker did not come back with the settings of Origin - rolling back."
    if [ -f "$CFG.deplo-bak" ]; then mv "$CFG.deplo-bak" "$CFG"; else rm -f "$CFG"; fi
    systemctl restart docker >&9 2>&9 || true
    return 1
  fi
}

# $1 = stop: refuse a host that cannot hold a remap (the panel installer); otherwise warn (a server
# agent: the panel decides whether to accept it).
apply_origin_docker() {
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
  configure_docker_origin "$remap" || {
    err "The Docker settings of Origin were not applied."
    exit 1
  }
}

# The proxy's blocks in an install with Origin; $1 is the folder next to its compose file.
origin_traefik_blocks() {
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

# The profile is written at the first boot only, so a Deplo in use never gets Origin.
# A re-run of an install with Origin is its update, and stays one.
# `hosting` is what it was called up to Deplo 1.0.
resolve_origin() {
  [ -f "$ENV_FILE" ] || return 0
  # Updates re-run this with no flags, so the choice is read back.
  if grep -q '^DEPLO_NO_USERNS_REMAP=1$' "$ENV_FILE"; then NO_USERNS_REMAP=1; fi
  if grep -qE '^DEPLO_PROFILE=(origin|hosting)$' "$ENV_FILE"; then DEPLO_ORIGIN=1; return 0; fi
  [ "${DEPLO_ORIGIN:-0}" = 1 ] || return 0
  err "This server already runs Deplo: --origin only sets up a new install."
  note "Re-run without --origin to update it, or install Deplo with Origin on a clean server."
  # Nothing was updated, so the Updates tab has no refusal to show.
  REFUSED_LEFT=1
  exit 1
}
resolve_origin

# A fresh install with Origin only: on an update the containers are Deplo's own.
refuse_used_docker() {
  { [ "${DEPLO_ORIGIN:-0}" = 1 ] && [ ! -f "$ENV_FILE" ]; } || return 0
  local found
  found="$(docker ps -aq | wc -l | tr -d ' ')"
  [ "$found" != 0 ] || return 0
  err "Docker on this server already has $found container(s): --origin needs a clean server."
  note "Docker's settings were not changed. Install Deplo with Origin on a server without containers."
  exit 1
}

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

ensure_docker

if ! docker compose version >/dev/null 2>&1; then
  err "Docker Compose v2 (\`docker compose\`) is required but was not found."
  note "Update Docker (it bundles the compose plugin) and re-run."
  exit 1
fi

refuse_used_docker

# Every build runs through buildx, and a distribution's own Docker packages leave it out.
ensure_buildx() {
  docker buildx version >/dev/null 2>&1 && { ok "Docker Buildx $(docker buildx version 2>/dev/null | awk '{print $2}')"; return; }
  spin_start "Installing Docker Buildx"
  # Docker's own repository and the distribution's name the package differently.
  local pkg
  if command -v apt-get >/dev/null 2>&1; then apt-get update -qq >&9 2>&9 </dev/null || true; fi
  for pkg in docker-buildx-plugin docker-buildx docker-cli-buildx; do
    if command -v apt-get >/dev/null 2>&1; then
      DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$pkg" || true
    elif command -v dnf >/dev/null 2>&1; then dnf install -y -q "$pkg" || true
    elif command -v yum >/dev/null 2>&1; then yum install -y -q "$pkg" || true
    elif command -v zypper >/dev/null 2>&1; then zypper --non-interactive install -y "$pkg" || true
    elif command -v pacman >/dev/null 2>&1; then pacman -Sy --noconfirm "$pkg" || true
    elif command -v apk >/dev/null 2>&1; then apk add --no-cache "$pkg" || true
    fi >&9 2>&9 </dev/null
    if docker buildx version >/dev/null 2>&1; then spin_ok "Docker Buildx installed"; return; fi
  done
  spin_warn "Could not install Docker Buildx"
  note "Apps built from a repository or a Dockerfile will not build until it is there."
}

ensure_buildx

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

ensure_git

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

configure_docker_address_pools
configure_docker_ipv6
ensure_clat

if [ "${DEPLO_ORIGIN:-0}" = 1 ]; then
  apply_origin_docker stop
  # The panel reads its own data folder on the host, owned by the host's root.
  PANEL_USERNS='    userns_mode: "host"'
fi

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
  for old in "$(live_panel_route)" "$(live_panel_fallback)" \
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
if [ "${DEPLO_ORIGIN:-0}" = 1 ]; then
  env_put DEPLO_PROFILE origin
  [ "${NO_USERNS_REMAP:-0}" != 1 ] || env_put DEPLO_NO_USERNS_REMAP 1
fi

# The token that lets THIS machine enroll itself as a server (agent 0). Appended
# rather than written in the block above so an instance installed before host
# enrollment existed gets one by re-running this script - which is also the
# documented repair when the enrollment at the end of this script fails.
# Deplo reads it from its environment and arms a one-time bootstrap on the server
# row; the agent installer below presents the same token to claim it.
trace_off                        # the enrollment token, here and at its one use
# A token enrolls once: with the agent gone (uninstalled, data kept), the panel needs a new one.
if [ "$MODE" = update ] && [ -z "$TAKEOVER" ] && [ ! -s /var/lib/deplo-agent/agent.crt ]; then
  sed -i '/^DEPLO_HOST_BOOTSTRAP_TOKEN=/d' "$ENV_FILE"
fi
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
PUBLIC_URL="https://$PANEL_HOST"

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
  local tls='            tls:\n              certResolver: letsencrypt\n'
  [ "$HTTPS_PORT" = 443 ] || tls='            tls: {}\n'
  ! own_certificate_host "$2" || tls='            tls: {}\n'
  # Only Cloudflare reaches a tunnel's name, and it serves the certificate itself.
  [ -z "${TRAEFIK_TUNNEL_SERVICE:-}" ] || [ "$1" != deplo-panel ] || tls='            tls: {}\n'
  printf '          %s:\n            rule: Host(`%s`)\n            entryPoints:\n              - websecure\n            service: deplo-panel\n            priority: 2\n'"$tls" "$1" "$2"
  # Servers link in on this same name (ADR-0040). Never a bare Path(): this proxy
  # routes every app too, and would take the path from all of them.
  printf '          %s-link:\n            rule: Host(`%s`) && Path(`/api/agent/link`)\n            entryPoints:\n              - websecure\n            service: deplo-link\n            priority: 3\n'"$tls" "$1" "$2"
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

# ==============================================================================
# 3. Traefik (always up; routes deployed apps, and the panel in domain mode)
# ==============================================================================
phase "Reverse proxy"

# The proxy stack every host runs, for the caller to write; $1 holds acme.json on the host.
# The panel's own blocks come in TRAEFIK_*, empty on a server; no ACME_EMAIL, no contact.
# container_name is how the agent knows OUR proxy: without it the panel's settings go read-only.
traefik_compose() {
# Pinned, and never v3.3 or older: Docker Engine 29 raised the minimum API to 1.40, which Traefik <=3.3 cannot negotiate.
cat <<YAML
services:
  traefik:
    image: traefik:v3.8.3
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
      # Temporary: a browser remembers a 301, and one it met while an app served
      # over plain HTTP was down would keep it on an https nothing answers.
      - --entrypoints.web.http.redirections.entrypoint.permanent=false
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
    image: tecnativa/docker-socket-proxy:3.4@sha256:4b1720d61e834edd1045a6ea10ed1695d86a61b9e84ea4a4fd07069298cc8fd2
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

# One renderer, called again by the takeover when the real ports come free. Blank
# lines from an empty block are harmless YAML, but stripped so the file an operator
# opens on the host reads like one somebody wrote.
write_traefik_compose() {
  [ "${DEPLO_ORIGIN:-0}" = 1 ] && origin_traefik_blocks "$(dirname "$TRAEFIK_COMPOSE")"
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

# ==============================================================================
# 4. Postgres + the Deplo control plane
# ==============================================================================
phase "Control plane"
update_step backup

# On an update, the way back. The image tag is what gets rolled back if the new
# version never answers; the dump is what an operator restores by hand if a
# migration is what went wrong - never automatically, because guessing which of
# the two failed is how you lose a database twice.
PREV_IMAGE=""
DUMP_PATH=""
if [ "$MODE" = update ]; then
  PREV_IMAGE="$(state_get image || true)"
  [ -n "$PREV_IMAGE" ] || PREV_IMAGE="$(awk '/^    image: ghcr.io\/deplocloud\/deplo/ {print $2}' "$DEPLO_DIR/docker-compose.yml" 2>/dev/null | head -n1 || true)"
  if docker ps --format '{{.Names}}' 2>/dev/null | grep -q '^deplo-postgres-1$'; then
    mkdir -p "$BACKUP_DIR"; chmod 700 "$BACKUP_DIR"
    DUMP_PATH="$BACKUP_DIR/pre-update-$(date -u '+%Y%m%d-%H%M%S').sql.gz"
    spin_start "Dumping the panel's database before updating"
    # Under its own name once whole: `deplo recover database` takes the newest one.
    rm -f "$BACKUP_DIR"/pre-update-*.part
    if docker exec deplo-postgres-1 pg_dump -U deplo -d deplo 2>&9 | gzip > "$DUMP_PATH.part" &&
      mv "$DUMP_PATH.part" "$DUMP_PATH"; then
      chmod 600 "$DUMP_PATH"
      # The version the copy belongs to: `deplo recover database` puts both back.
      [ -z "$PREV_IMAGE" ] || printf '%s\n' "$PREV_IMAGE" > "${DUMP_PATH%.sql.gz}.image"
      spin_ok "Pre-update dump saved" "$(du -h "$DUMP_PATH" 2>/dev/null | awk '{print $1}' || true)"
      # Three is enough to cover "the last update broke it" without turning the
      # panel's own disk into a backup destination. While a version keeps being refused nothing goes:
      # the copy from before its first try is the one worth having.
      [ -f "$REFUSED_NOTE" ] || ls -1t "$BACKUP_DIR"/pre-update-*.sql.gz 2>/dev/null | tail -n +4 |
        while IFS= read -r old; do rm -f "$old" "${old%.sql.gz}.image"; done || true
    else
      rm -f "$DUMP_PATH.part"; DUMP_PATH=""
      spin_warn "Could not dump the database - continuing without a pre-update copy"
    fi
  fi
fi

# Compose-substituted vars are escaped (\${...}); shell-computed values inline.
# Same reason as the proxy's: the takeover re-renders this when the real ports
# come free.
write_panel_compose() {
cat > "$DEPLO_DIR/docker-compose.yml" <<EOF
services:
  postgres:
    image: postgres:16-alpine
    restart: unless-stopped
    logging:
      driver: local
      options:
        max-size: 20m
        max-file: "5"
    environment:
      - POSTGRES_USER=deplo
      - POSTGRES_PASSWORD=\${DEPLO_DB_PASSWORD}
      - POSTGRES_DB=deplo
    volumes:
      - deplo-postgres:/var/lib/postgresql/data
    # Its own internal leg, the same rule the socket proxy above follows: it holds
    # only these two, so nothing else reaches the database directly. The panel is
    # on this leg and on \`deplo\`, and no tenant is on either, so the name
    # \`postgres\` is no longer answerable by an app - it stays on the reserved
    # list anyway, because a list costs nothing and an assumption does.
    networks:
      - deplo-internal
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U deplo -d deplo"]
      interval: 10s
      timeout: 5s
      retries: 5

  deplo:
    image: $DEPLO_IMAGE
    restart: unless-stopped
    # Fixed, so a recreated container still owns the scheduler leases its predecessor held.
    hostname: deplo
${PANEL_USERNS:-}
    logging:
      driver: local
      options:
        max-size: 20m
        max-file: "5"
    depends_on:
      postgres:
        condition: service_healthy
    environment:
      - NODE_ENV=production
      - DEPLO_DATA_DIR=/data
      - DEPLO_SECRET=\${DEPLO_SECRET}
      # Quoted: an IPv6 address can end in "::", and an unquoted list item that ends
      # in ":" is a YAML mapping, which compose rejects (environment.[n]: unexpected type).
      - "DEPLO_PUBLIC_URL=$PUBLIC_URL"
      - "DEPLO_SERVER_IP=$SERVER_IP"
      # Both kinds, so the panel can move its apps' generated addresses between them.
      - "DEPLO_SERVER_IPV4=$SERVER_IPV4"
      - "DEPLO_SERVER_IPV6=$SERVER_IPV6"
      - DEPLO_HOST_BOOTSTRAP_TOKEN=\${DEPLO_HOST_BOOTSTRAP_TOKEN}
      - DEPLO_SETUP_KEY=\${DEPLO_SETUP_KEY}
      - "DEPLO_HOST_NAME=$HOST_NAME"
      # The host port the line above publishes the panel on. The panel cannot see
      # its own port map, and it needs it to hand this machine's own agent an
      # address that works before the proxy's ports are Deplo's.
      - "DEPLO_PANEL_PORT=$PANEL_PORT"
      # And the host port it publishes the agent link on, which this machine's own
      # agent links to over loopback.
      - "DEPLO_LINK_PORT=$LINK_PORT"
      # Empty on an ordinary install. The panel seeds its takeover state from
      # this once, then owns it - so the cutover clearing it changes nothing.
      - "DEPLO_TAKEOVER=$TAKEOVER"
      - DEPLO_DATABASE_URL=postgres://deplo:\${DEPLO_DB_PASSWORD}@postgres:5432/deplo
      - DEPLO_ACME_EMAIL=\${ACME_EMAIL}
      # off: whoever runs this install manages Deplo's updates, so the panel never installs one itself.
      - DEPLO_AUTO_UPDATE=\${DEPLO_AUTO_UPDATE:-}
      # origin: read once, at the first boot (EXT-4).
      - DEPLO_PROFILE=\${DEPLO_PROFILE:-}
    # NO docker.sock. The panel is the one container on this host reachable from
    # the internet, and a socket mount is root on the box for whoever reaches it -
    # so ADR-0006's "the control plane never touches a Docker socket" has to hold
    # here in the compose file, not just in the code. Everything host-coupled goes
    # over mTLS gRPC to the server agent, including on THIS host (agent 0), which
    # runs as its own systemd unit outside this stack.
    volumes:
      - /opt/deplo/data:/data
    networks:
      - deplo
      - deplo-internal
$DEPLO_EXPOSE

volumes:
  deplo-postgres:

networks:
  deplo:
    external: true
  # The panel and its database, and nothing else on it.
  deplo-internal:
    internal: true
EOF
}

# The host CLI. Deplo's break-glass tool lives INSIDE the panel image (there is
# no source tree on the host to `bun run`), and nobody should have to know the
# container's name to reach it.
# https://deplo.build/docs/operations/recovery
write_deplo_cli() {
cat > /usr/local/bin/deplo <<EOF
#!/usr/bin/env bash
# Deplo host CLI - written by install.sh, safe to delete and re-run.
set -uo pipefail

dc() { docker compose -f "$DEPLO_DIR/docker-compose.yml" --env-file "$ENV_FILE" "\$@"; }

# Puts back the copy an update took first, and the version it belongs to: never on its own.
# https://deplo.build/docs/operations/recovery#an-update-broke-deplo
restore_database() {
  local dump="\${1:-}" image="" answer="" keep
  [ -n "\$dump" ] || dump="\$(ls -1t "$BACKUP_DIR"/pre-update-*.sql.gz 2>/dev/null | head -n1)"
  if [ -z "\$dump" ] || [ ! -f "\$dump" ]; then
    echo "No database copy to restore: Deplo takes one in $BACKUP_DIR before each update." >&2
    return 1
  fi
  [ ! -f "\${dump%.sql.gz}.image" ] || image="\$(cat "\${dump%.sql.gz}.image")"
  echo
  echo "  This puts back Deplo's database from \$(basename "\$dump")."
  echo "  Everything changed in Deplo since that copy was taken is lost."
  [ -z "\$image" ] || echo "  Deplo also goes back to \$image, the version that copy belongs to."
  echo "  The database as it is now is saved first, next to the copy."
  echo
  read -r -p "  Type restore to continue: " answer || true
  if [ "\$answer" != restore ]; then echo "  Nothing changed."; return 1; fi
  keep="$BACKUP_DIR/before-restore-\$(date -u '+%Y%m%d-%H%M%S').sql.gz"
  if ! dc exec -T postgres pg_dump -U deplo -d deplo | gzip > "\$keep"; then
    rm -f "\$keep"
    echo "  Could not save the database as it is now, so nothing was restored." >&2
    return 1
  fi
  chmod 600 "\$keep"
  sed -n "/^    image: postgres:/!s|^    image: ||p" "$DEPLO_DIR/docker-compose.yml" > "\${keep%.sql.gz}.image"
  dc stop deplo
  if ! dc exec -T postgres psql -q -v ON_ERROR_STOP=1 -U deplo -d postgres \\
      -c 'DROP DATABASE deplo WITH (FORCE)' -c 'CREATE DATABASE deplo OWNER deplo' ||
    ! gunzip -c "\$dump" | dc exec -T postgres psql -q -v ON_ERROR_STOP=1 -U deplo -d deplo > /dev/null; then
    echo "  The restore failed. Put back the database as it was: deplo recover database \$keep" >&2
    return 1
  fi
  if [ -n "\$image" ]; then
    sed -i "/^    image: postgres:/!s|^    image: .*|    image: \$image|" "$DEPLO_DIR/docker-compose.yml"
    sed -i -e "s|^image=.*|image=\$image|" -e "s|^version=.*|version=\${image##*:}|" "$STATE_FILE" 2>/dev/null || true
  fi
  dc up -d deplo
  echo "  Restored. The database as it was is in \$keep."
}

case "\${1:-}" in
  recover)
    shift
    if [ "\${1:-}" = database ]; then shift; restore_database "\$@"; exit; fi
    # \`run\`, not \`exec\`: a panel that will not start is exactly when this is
    # needed, and \`exec\` answers "service deplo is not running". Quiet, because
    # five lines of container progress and then two silent seconds read as a
    # hang. -T is what a pipe needs; \`password\` prompts, so keep a real TTY.
    # This installer is newer than any image that predates the bundled tool, so
    # say which one is behind rather than let node throw MODULE_NOT_FOUND.
    inner='[ -f /app/recover.js ] || { printf "\\n  This Deplo is older than the recovery tool. Run: deplo update\\n\\n" >&2; exit 1; }; exec node /app/recover.js "\$@"'
    if [ -t 0 ]; then dc --progress quiet run --rm deplo sh -c "\$inner" deplo "\$@"
    else dc --progress quiet run --rm -T deplo sh -c "\$inner" deplo "\$@"; fi
    ;;
  logs)    shift; dc logs -f --tail "\${1:-200}" deplo ;;
  restart) shift; dc restart deplo ;;
  update)
    shift
    # Refresh the copy install.sh keeps of itself, then run it. Only a whole script that parses
    # replaces it, by rename, so a bash still reading the old one is untouched; a failed
    # refresh still runs the stored one rather than leaving \`deplo update\` dead offline.
    new="\$(mktemp "$DEPLO_DIR/.install.sh.XXXXXX")" &&
      curl -fsSL "$INSTALLER_URL" -o "\$new" 2>/dev/null && [ -s "\$new" ] && bash -n "\$new" 2>/dev/null &&
      chmod 700 "\$new" && mv -f "\$new" "$DEPLO_DIR/install.sh"
    rm -f "\${new:-}"
    exec "$DEPLO_DIR/install.sh" "\$@"
    ;;
  *)
    cat <<'USAGE'
Deplo on this host

  deplo recover [command]   break-glass account and address recovery
  deplo recover database    put back the copy taken before the last update
  deplo logs [lines]        follow Deplo's logs
  deplo restart             restart Deplo
  deplo update              update to the newest version (canary too, if turned on)

Run \`deplo recover\` on its own for the recovery commands.
USAGE
    [ -n "\${1:-}" ] && exit 1 || exit 0
    ;;
esac
EOF
chmod 755 /usr/local/bin/deplo
}
write_deplo_cli

# Every install and update appends its whole trace to these two logs: keep the last few.
if [ -d /etc/logrotate.d ]; then
cat > /etc/logrotate.d/deplo <<'EOF'
/var/log/deplo-install.log /var/log/deplo-update.log {
  size 5M
  rotate 3
  compress
  missingok
  notifempty
  copytruncate
}
EOF
fi

# Pull the control-plane image first so a bad version tag (or, on an update, the
# newest image) fails clearly instead of a cryptic compose error. The image is
# public, so let Docker's own message through rather than guessing the cause.
# A pinned image is only ever skipped when it is REALLY here: an update must
# still pull, or `latest` would never move again.
[ "$IMAGE_PINNED" = true ] || update_step download
if [ "$IMAGE_PINNED" = true ] && docker image inspect "$DEPLO_IMAGE" >/dev/null 2>&9; then
  skip "$DEPLO_IMAGE is already on this host"
elif ! spin_run "Pulling $DEPLO_IMAGE" docker pull "$DEPLO_IMAGE"; then
  err "Could not pull $DEPLO_IMAGE."
  note "Check the internet connection, and that $VERSION_LABEL is a released version."
  note "Transcript: $UI_LOG"
  exit 1
fi

# Only now: a version that cannot be pulled must not be the one the host CLI runs, nor the installed one.
keep_before "$DEPLO_DIR/docker-compose.yml"
write_panel_compose

update_step restart
STACK_UP=true
spin_run "Starting Postgres and the Deplo control plane" \
  docker compose -f "$DEPLO_DIR/docker-compose.yml" --env-file "$ENV_FILE" up -d || STACK_UP=false

# Over loopback, never the domain: DNS may not point here yet and the certificate
# may not have issued, while 127.0.0.1 answers from the moment the panel is up.
# Plain http is fine on it - the bootstrap is HMAC-signed by the token and the
# packet never leaves the host. Used only to bootstrap; afterwards the agent links
# to the panel on $LINK_PORT, over loopback too.
AGENT_BOOTSTRAP_URL="http://127.0.0.1:$PANEL_PORT"

wait_for_panel() {
  local tries="$1" i=0
  while [ "$i" -lt "$tries" ]; do
    curl -fsS -o /dev/null --max-time 4 "$AGENT_BOOTSTRAP_URL/api/health" </dev/null 2>/dev/null && return 0
    i=$((i + 1)); sleep 2
  done
  return 1
}

# The new version answers: the next update rolls back to it, and no refused
# update is left for the panel to show.
panel_started() {
  state_set image "$DEPLO_IMAGE"
  state_set version "$DEPLO_VERSION"
  state_set installed_at "$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
  rm -f "$REFUSED_NOTE" "$STEP_NOTE" "$DEPLO_DIR/docker-compose.yml.before" "$TRAEFIK_COMPOSE.before"
}

# Both stacks as the update found them: an older image under a newer setup can lose the host's
# files, and a proxy set up by a broken one stays broken.
put_back_stacks() {
  local configs
  [ ! -f "$DEPLO_DIR/docker-compose.yml.before" ] \
    || mv -f "$DEPLO_DIR/docker-compose.yml.before" "$DEPLO_DIR/docker-compose.yml"
  sed -i "/^    image: postgres:/!s|^    image: .*|    image: $PREV_IMAGE|" "$DEPLO_DIR/docker-compose.yml"
  [ -f "$TRAEFIK_COMPOSE.before" ] || return 0
  if cmp -s "$TRAEFIK_COMPOSE.before" "$TRAEFIK_COMPOSE"; then rm -f "$TRAEFIK_COMPOSE.before"; return 0; fi
  configs="$(traefik_configs)"
  mv -f "$TRAEFIK_COMPOSE.before" "$TRAEFIK_COMPOSE"
  traefik_up "$configs" || true
}

# Back to the image that answered before, the database as it is. Why the new one
# did not start is read before `up -d` recreates its container, and left for the
# Updates tab (ADR-0041); a release that refuses to start logs one line saying so, else $1 says it.
roll_back_update() {
  local logs reason
  logs="$(docker compose -f "$DEPLO_DIR/docker-compose.yml" --env-file "$ENV_FILE" logs --no-color --tail 300 deplo \
    </dev/null 2>&1 | tr -d '\r' || true)"
  printf '%s\n' "$logs" >&9
  reason="$(printf '%s\n' "$logs" | sed -n 's/^.*\[deplo\] Update refused: //p' | tail -n1 | cut -c1-300 || true)"
  warn "Rolling back to $PREV_IMAGE"
  [ -z "$reason" ] || note "$reason"
  leave_refused_note "${reason:-${1:-The new version did not start, so Deplo went back to the one that was running.}}"
  put_back_stacks
  docker compose -f "$DEPLO_DIR/docker-compose.yml" --env-file "$ENV_FILE" up -d >&9 2>&9 || true
  wait_for_panel 30 || return 1
  ok "Rolled back - the panel is answering on $PREV_IMAGE again"
  [ -n "$reason" ] || note "The failed version's own logs are in $UI_LOG"
  [ -z "$DUMP_PATH" ] || note "Pre-update database dump: $DUMP_PATH - put it back with: deplo recover database"
}

update_step start
[ "$STACK_UP" = false ] || spin_start "Waiting for the control plane to answer"
OFF_ADDRESS=""
if [ "$STACK_UP" = true ] && wait_for_panel 60 \
  && { [ "$PROXY_ANSWERED" != true ] || wait_for_proxy 30 || { OFF_ADDRESS=1; false; }; }; then
  spin_ok "Control plane running" "$DEPLO_IMAGE"
  panel_started
else
  if [ -n "$OFF_ADDRESS" ]; then
    spin_err "The control plane runs, but no longer answers on https://$PANEL_HOST"
  elif [ "$STACK_UP" = true ]; then
    spin_err "The control plane did not answer on $AGENT_BOOTSTRAP_URL after 2 minutes"
  fi
  # An UPDATE has somewhere to go back to. A first install does not, and pretending
  # otherwise would just hide the logs the operator needs.
  if [ "$MODE" = update ] && [ -n "$PREV_IMAGE" ] \
    && { [ -n "$OFF_ADDRESS" ] || [ "$PREV_IMAGE" != "$DEPLO_IMAGE" ]; }; then
    roll_back_update "${OFF_ADDRESS:+The new version did not answer on its address, so Deplo went back to the one that was running.}" && exit 1
    err "The rollback did not come up either."
  fi
  note "Logs: docker compose -f $DEPLO_DIR/docker-compose.yml logs deplo"
  [ -n "$DUMP_PATH" ] && note "Pre-update database dump: $DUMP_PATH - put it back with: deplo recover database"
  note "Transcript: $UI_LOG"
  exit 1
fi

# A host's provisioning names the owner, so the account exists before anyone opens
# the panel. The password goes in on stdin: never on a command line, never on disk.
OWNER_CREATED=false
if [ -n "$OWNER_EMAIL" ]; then
  if ! setup_pending; then
    skip "An account already exists" "--owner-email left it as it is"
  else
    trace_off
    OWNER_OUT="$(printf '%s' "$OWNER_PASSWORD" |
      /usr/local/bin/deplo recover bootstrap-owner "$OWNER_EMAIL" 2>&1)" && OWNER_CREATED=true
    trace_on
    ui_log "$OWNER_OUT"
    if [ "$OWNER_CREATED" = true ]; then
      ok "Owner account created" "$OWNER_EMAIL"
    else
      err "Could not create the owner account for $OWNER_EMAIL."
      printf '%s\n' "$OWNER_OUT" | while IFS= read -r l; do [ -n "$l" ] && note "$l"; done
      note "Re-running this script with the same flags tries again."
      exit 1
    fi
  fi
fi

# ==============================================================================
# 5. This host is a server too (agent 0)
# ==============================================================================
#
# Without this, a brand-new install comes up with an EMPTY server list and the
# first deploy is impossible: every deploy goes through a server agent, and the
# only other way to get one is to copy a command out of the dashboard and paste
# it into an SSH session on this very box. Deplo exists to remove that trip, so
# the installer - which is already root here - does it.
#
# The panel cannot do this for itself: it runs in a container with no Docker
# socket and no host access, on purpose. What it CAN do is arm a one-time
# bootstrap on its own server row from $HOST_TOKEN, which is exactly the token
# handed to the agent installer below. From there the agent calls home and gets
# its certificate signed like any other server - no second trust path.
phase "This host as a server"

# "An agent is installed" is not "an agent enrolled with ME": the migration wizard
# puts one on the source host, which is this very box on a takeover. Its bootstrap
# env records the panel it answered to; no record at all predates the file, so ours.
agent_is_ours() {
  local u
  u="$(sed -n 's/^DEPLO_BOOTSTRAP_URL=//p' /var/lib/deplo-agent/bootstrap.env 2>/dev/null | tail -n1)"
  [ -n "$u" ] || return 0
  u="${u#*://}"; u="${u%%/*}"
  case "$u" in \[*) u="${u#\[}"; u="${u%%]*}" ;; *) u="${u%%:*}" ;; esac
  case "$u" in
    127.0.0.1 | localhost | "$SERVER_IP" | "$TARGET_IP" | "$FALLBACK_HOST" | "$PANEL_HOST") return 0 ;;
  esac
  return 1
}

# The token on stdin keeps it out of `ps`; an older panel's installer only takes it as an argument.
# This machine's own server: its agent is replaced, never refused as a second install.
run_agent_installer() {
  if grep -q token-stdin "$1"; then
    printf '%s\n' "$HOST_TOKEN" | DEPLO_REINSTALL=1 DEPLO_IP_FAMILY="${IP_FAMILY:-}" DEPLO_NO_USERNS_REMAP="${NO_USERNS_REMAP:-0}" bash "$1" - "$AGENT_BOOTSTRAP_URL" --quiet
  else
    DEPLO_REINSTALL=1 DEPLO_IP_FAMILY="${IP_FAMILY:-}" DEPLO_NO_USERNS_REMAP="${NO_USERNS_REMAP:-0}" bash "$1" "$HOST_TOKEN" "$AGENT_BOOTSTRAP_URL" --quiet
  fi
}

# Installed is not enrolled: the certificate is what the panel answers with.
agent_enrolled() {
  local i=0
  until [ -s /var/lib/deplo-agent/agent.crt ]; do
    i=$((i + 1)); [ "$i" -lt 30 ] || return 1
    sleep 1
  done
}

enroll_this_host() {
  if [ -x /usr/local/bin/deplo-agent ]; then
    # Only an UPDATE keeps an agent that is here: a fresh install minted a new
    # secret, so a new CA, and an agent enrolled with the previous one answers
    # nothing - it read as "already installed" and every deploy then failed.
    # Its certificate says it enrolled: without one, a re-run is the way to finish.
    if [ "$MODE" = update ] && [ -s /var/lib/deplo-agent/agent.crt ] && agent_is_ours; then
      ok "Server agent already installed on this host"
      return 0
    fi
    step "Enrolling the agent that is already here with this panel"
  fi
  # No `sudo`: this script already runs as root (checked at the top). `--quiet`
  # because the agent installer renders the same interface, and two of them
  # stacked reads as the script having started over.
  # Fetched to a file rather than straight into a pipe: `curl -f | bash` throws the
  # body away, and the body is the only place the panel says WHY it would not serve
  # an installer. A bare "curl: (22)" was the whole diagnosis for an agent that
  # never went on.
  local script code
  script="$(mktemp)"
  spin_start "Installing the server agent on this host"
  trace_off                      # $HOST_TOKEN is on this command line
  code="$(curl -sSL -o "$script" -w '%{http_code}' \
            "$AGENT_BOOTSTRAP_URL/install-agent.sh" </dev/null 2>&9 || true)"
  if [ "$code" = 200 ] && run_agent_installer "$script" >&9 2>&9 && agent_enrolled; then
    trace_on
    rm -f "$script"
    spin_ok "Server agent installed" "this host is now a Deplo server"
    return 0
  fi
  trace_on
  spin_err "The server agent did not install"
  # The panel answers a plain-text reason on every refusal; show it rather than
  # the status code alone.
  if [ -n "$code" ] && [ "$code" != 200 ]; then
    note "The dashboard answered $code for /install-agent.sh:"
    head -n 4 "$script" 2>/dev/null | sed 's/^#[[:space:]]*//' |
      while IFS= read -r l; do [ -n "$l" ] && note "  $l"; done
  fi
  rm -f "$script"
  return 1
}

# Warn and carry on. A panel that is up with one server left to finish is a far
# better place to land than no panel at all, and everything needed to retry is on
# the box: re-running this script re-arms the token and installs the agent again.
HOST_ENROLLED=true
if ! enroll_this_host; then
  HOST_ENROLLED=false
  err "This host was not added as a server. Deplo itself is installed and running."
  note "Transcript: $UI_LOG"
  # Said out loud on a takeover: the migration copies every byte through the agent
  # ON THIS HOST, so without one the data phase cannot start at all.
  if [ -n "$TAKEOVER" ]; then
    note "No data can be copied off $(platform_label "$TAKEOVER") until it is one."
    note "Re-run $DEPLO_DIR/install.sh here, or copy the command the dashboard"
    note "offers under Settings > Servers - both install the agent on this machine."
  else
    note "Re-run this script to try again, or add the server from Settings > Servers."
  fi
fi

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

# ==============================================================================
# 6. Summary
# ==============================================================================
TOTAL=$(( SECONDS - UI_T0 ))
if [ "$FIRST_INSTALL" != true ]; then
  card_open "Deplo updated in ${TOTAL}s"
else
  card_open "Deplo installed in ${TOTAL}s"
fi
# During a takeover the way in is the side door, written now so the card can
# print it; the address itself is the same before and after.
TAKEOVER_DOOR=""
if [ -n "$TAKEOVER" ] && [ "$TAKEOVER_PAST" = 0 ]; then
  FOREIGN_LABEL="$(platform_label "$TAKEOVER")"
  TAKEOVER_DOOR="$(takeover_side_door)"
fi
# The setup link carries a 32-character key and never fits this box, and a
# truncated link is a dead one: it is printed whole under "Next" instead.
if [ -n "$TAKEOVER_DOOR" ]; then
  card_kv "Dashboard" "$PUBLIC_URL, once the machine is Deplo's"
else
  card_kv "Dashboard" "$PUBLIC_URL"
fi
[ "$USE_DOMAIN" = true ] && [ "$FALLBACK_OFF" != true ] && card_kv "Also at" "https://$FALLBACK_HOST"
card_kv "Version" "$VERSION_LABEL"
card_kv "Data dir" "$DEPLO_DIR"
card_kv "Database" "Postgres, private network only"
card_kv "Proxy" "Traefik, ports $HTTP_PORT/$HTTPS_PORT, automatic HTTPS"
# Said either way. Omitted, a failed enrolment left a card that read like a clean
# install of something that cannot deploy anything yet.
if [ "$HOST_ENROLLED" = true ]; then
  card_kv "Server" "${HOST_NAME:-$SERVER_IP}, this machine"
else
  card_kv "Server" "NOT installed - re-run this script on this host"
fi
card_close

# The DNS, certificate and callback notes. A takeover gets them too: on a machine
# whose ports have just changed hands they matter more, not less.
closing_notes() {
  if is_ipv4 "$PANEL_HOST"; then
    note "The browser warns about the certificate: Deplo signs its own for an IP address."
    [ "$FALLBACK_OFF" = true ] || note "$FALLBACK_HOST answers too, where this network reaches it."
  elif [ "$USE_DOMAIN" = true ]; then
    note "Point $DEPLO_DOMAIN at $TARGET_IP; the certificate issues on the first request."
    [ "$FALLBACK_OFF" = true ] || note "$FALLBACK_HOST answers too, so the panel stays reachable while its DNS moves."
  else
    note "$FALLBACK_HOST already resolves to this server, so there is no DNS to set up."
    if private_generated_host "$FALLBACK_HOST"; then
      note "The browser warns about the certificate: none can issue for a private address."
    # Only true while the panel is still on its interim ports: the challenge needs
    # 80, so nothing can issue until the cutover moves them.
    elif [ "$HTTP_PORT" = 80 ]; then
      note "Its certificate issues on the first request."
    else
      note "The browser warns about the certificate: none can issue while Deplo waits"
      note "on a temporary port. It issues once Deplo takes 80 and 443."
    fi
    note "To use your own domain, re-run with --domain <your domain>."
  fi
  note "Locked out? ssh -L $PANEL_PORT:localhost:$PANEL_PORT root@$SERVER_IP, then open http://localhost:$PANEL_PORT"
  note "Lost the owner account? \`deplo recover owner <username>\` on this host."
  note "GitHub must be able to reach $PUBLIC_URL for callbacks and webhooks."
}

# A takeover writes its own "Next" - the ordinary one would tell somebody to go
# and deploy an app on a machine whose ports still belong to another panel.
if [ -n "$TAKEOVER" ]; then
  FOREIGN_LABEL="$(platform_label "$TAKEOVER")"
  if [ "$TAKEOVER_WORKER" = true ]; then
    takeover_watch
    [ "$UI_LOG" = /dev/null ] || note "Transcript: $UI_LOG"
    printf '\n'
    exit 0
  fi
  # A person's run: make sure the unit is there, say where things stand, and go.
  if takeover_unit_active; then
    ok "deplo-takeover.service is watching the dashboard"
  elif takeover_unit_install; then
    ok "deplo-takeover.service installed" "it takes the ports when the dashboard says so"
  fi
  case "$TAKEOVER_STATE" in
    ready) note "The dashboard has asked for the machine; the ports are being moved now." ;;
    done | removing) note "The ports are Deplo's; $FOREIGN_LABEL is being removed now." ;;
    *) takeover_next "$TAKEOVER_DOOR" ;;
  esac
  [ "$UI_LOG" = /dev/null ] || note "Transcript: $UI_LOG"
  printf '\n'
  exit 0
fi

printf ' %bNext%b\n' "$C_B" "$C_OFF"
if [ "$FIRST_INSTALL" = true ]; then
  printf '   1  Open %b%s%b and %s.\n' "$C_ACC" "$(first_url)" "$C_OFF" "$(first_action)"
  printf '   2  Connect a repository from Settings > Git.\n'
  printf '   3  Deploy your first app.\n\n'
else
  printf '   Open %b%s%b - your apps kept running throughout.\n\n' "$C_ACC" "$PUBLIC_URL" "$C_OFF"
  # An update is exactly when somebody is re-running this to find the setup link
  # they lost - but only while there is still an account to create.
  setup_pending && note "No account yet? Create it at $(setup_url)"
fi

closing_notes
[ "$UI_LOG" = /dev/null ] || note "Transcript: $UI_LOG"
printf '\n'
