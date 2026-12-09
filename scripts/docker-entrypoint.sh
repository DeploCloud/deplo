#!/bin/sh
# The panel runs as `deplo`. Data a root-run panel left is handed over once: chown runs only
# while a file there is not ours yet. A volume that refuses it (read-only, root-squashed)
# keeps the root run, rather than a panel that cannot write.
data="${DEPLO_DATA_DIR:-/data}"
if [ "$(id -u)" = 0 ]; then
  if [ -z "$(find "$data" ! -user deplo -print -quit 2>/dev/null)" ] || chown -R deplo:nodejs "$data"; then
    exec su-exec deplo "$@"
  fi
  echo "[deplo] $data could not be handed to the deplo user, so Deplo runs as root" >&2
fi
exec "$@"
