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
  umask 077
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
