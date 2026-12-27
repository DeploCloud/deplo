#!/usr/bin/env bash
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
# @include scripts/install/shared/ui.sh

# @include scripts/install/panel/flags.sh

# @include scripts/install/panel/host-helpers.sh

# @include scripts/install/shared/ipv6.sh

# @include scripts/install/panel/platform.sh

# @include scripts/install/panel/versions.sh

# @include scripts/install/panel/host-state.sh

# @include scripts/install/panel/start.sh

# @include scripts/install/panel/preflight.sh

# @include scripts/install/panel/docker.sh

# @include scripts/install/panel/workspace.sh

# @include scripts/install/panel/traefik.sh

# @include scripts/install/panel/control-plane.sh

# @include scripts/install/panel/agent-zero.sh

# @include scripts/install/panel/takeover.sh

# @include scripts/install/panel/summary.sh
