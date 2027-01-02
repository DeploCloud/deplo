#!/usr/bin/env bash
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
# A server of a Deplo with Origin (DEP-287): the dashboard prefixes the command with DEPLO_ORIGIN=1.
ORIGIN="${DEPLO_ORIGIN:-0}"
NO_USERNS_REMAP="${DEPLO_NO_USERNS_REMAP:-0}"

UI_LOG="${DEPLO_LOG_FILE:-/var/log/deplo-agent-install.log}"
UI_ACTION="install"
# @include scripts/install/shared/ui.sh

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

# @include scripts/install/shared/ipv6.sh

# @include scripts/install/agent/preflight.sh

# @include scripts/install/agent/docker.sh

# @include scripts/install/agent/binary.sh

# @include scripts/install/agent/traefik.sh

# @include scripts/install/agent/systemd.sh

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
