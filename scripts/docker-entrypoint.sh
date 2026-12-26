#!/bin/sh
# The panel runs as `deplo`. Data a root-run panel left is handed over once: only the folder and
# its first level are checked, so a start never walks the whole tree. A volume that refuses the
# chown (read-only, root-squashed) keeps the root run, rather than a panel that cannot write.
data="${DEPLO_DATA_DIR:-/data}"
if [ "$(id -u)" = 0 ]; then
  # Under Docker's userns-remap the image's files belong to a shifted user, and Next could not write its cache.
  chown -R deplo:nodejs /app/.next/cache 2>/dev/null || true
  if [ -z "$(find "$data" -maxdepth 1 ! -user deplo -print -quit 2>/dev/null)" ] || chown -R deplo:nodejs "$data"; then
    exec su-exec deplo "$@"
  fi
  echo "[deplo] $data could not be handed to the deplo user, so Deplo runs as root" >&2
fi
exec "$@"
