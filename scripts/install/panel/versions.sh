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
