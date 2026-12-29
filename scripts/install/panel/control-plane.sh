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
      # hosting: read once, at the first boot (EXT-4).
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
