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
