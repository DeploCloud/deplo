# ==============================================================================
# 1. Docker
# ==============================================================================
phase "Docker"

# @include scripts/install/shared/docker-install.sh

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

# @include scripts/install/shared/buildx.sh

# 1a. git --------------------------------------------------------------------
# @include scripts/install/shared/git.sh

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
  ensure_buildx
  ensure_git
  if git_too_old; then
    warn "git $(git --version | awk '{print $3}') is too old for private repositories"
    note "Apps from a private repository will not build until git is 2.31 or newer."
    note "Debian 12 and Ubuntu 22.04 ship a recent enough one."
  fi
fi

# @include scripts/install/shared/docker-pools.sh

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

# @include scripts/install/shared/hosting.sh

if [ "${HOSTING:-0}" = 1 ] && [ "$STORAGE_ONLY" != 1 ] && [ "$IMPORT_ONLY" != 1 ]; then
  apply_hosting_docker warn
fi
