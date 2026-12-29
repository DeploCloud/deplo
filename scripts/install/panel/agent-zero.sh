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
