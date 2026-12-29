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
