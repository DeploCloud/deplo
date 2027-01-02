usage() {
  ui_title "Deplo Installer"
  printf ' %bUsage%b\n' "$C_B" "$C_OFF"
  printf '   curl -fsSL https://raw.githubusercontent.com/DeploCloud/deplo/main/install.sh | bash\n\n'
  printf ' %bFlags%b\n' "$C_B" "$C_OFF"
  printf '   --check          run the preflight and exit, changing nothing\n'
  printf '   --domain <d>     serve the dashboard on this domain over HTTPS\n'
  printf '   --email <e>      Let'"'"'s Encrypt contact address\n'
  printf '   --version <v>    install this Deplo version instead of latest\n'
  printf '   --ipv4 | --ipv6  serve on this kind of address (default: IPv4 when there is one)\n'
  printf '   --owner-email <e>     create the owner account with a temporary password\n'
  printf '   --owner-password <p>  that password; the owner replaces it at first sign-in\n'
  printf '                         (DEPLO_OWNER_PASSWORD keeps it out of the process list)\n'
  printf '   --origin        install Deplo with Origin, to host customers (once, at the first install)\n'
  printf '   --no-userns-remap  with --origin: accept a server that cannot keep container users apart\n'
  printf '   --yes            take every default\n'
  printf '   --force          continue even if the preflight failed\n'
  printf '   --plain          ASCII output, no colour, no spinners\n'
  printf '   --no-color       colour off, keep the rest\n'
  printf '   --quiet          only warnings, errors and the summary\n'
  printf '   --log-file <p>   transcript location\n'
  printf '   --help\n\n'
  printf ' %bEnvironment%b  DEPLO_DOMAIN, ACME_EMAIL, DEPLO_VERSION, DEPLO_IP_FAMILY=ipv4|ipv6,\n' "$C_B" "$C_OFF"
  printf '               DEPLO_NAT64_DNS=<resolvers> (an IPv6-only server: your own DNS64),\n'
  printf '               DEPLO_SKIP_NET_CHECKS=1 (no outbound probes, no public-IP lookup),\n'
  printf '               DEPLO_TRACE=0 (transcript without the command trace),\n'
  printf '               DEPLO_IMAGE=<ref> (an image already on the host, no pull),\n'
  printf '               DEPLO_TAKEOVER=dokploy|coolify (replace that panel without being asked)\n\n'
}

# --- flags --------------------------------------------------------------------
CHECK_ONLY=false
ASSUME_YES=false
FORCE=false
WANT_HELP=false
OWNER_EMAIL=""
OWNER_PASSWORD="${DEPLO_OWNER_PASSWORD:-}"
IP_FAMILY="${DEPLO_IP_FAMILY:-}"
# The background half of a takeover, run by deplo-takeover.service: same script,
# same steps, and at the end it waits for the dashboard instead of a person.
TAKEOVER_WORKER=false
DEPLO_ORIGIN="${DEPLO_ORIGIN:-0}"
NO_USERNS_REMAP="${DEPLO_NO_USERNS_REMAP:-0}"
# Kept verbatim for the sudo re-exec below, which happens after they are consumed.
ORIG_ARGS=("$@")
while [ $# -gt 0 ]; do
  case "$1" in
    --owner-email | --owner-password | --domain | --email | --version | --log-file)
      [ $# -ge 2 ] || { ui_init; err "$1 needs a value."; exit 1; } ;;
  esac
  case "$1" in
    --check)     CHECK_ONLY=true ;;
    --yes|-y)    ASSUME_YES=true ;;
    --force)     FORCE=true ;;
    --owner-email)    OWNER_EMAIL="${2:-}"; shift ;;
    --owner-password) OWNER_PASSWORD="${2:-}"; shift ;;
    --plain)     UI_FORCE_PLAIN=1 ;;
    --no-color)  UI_FORCE_NOCOLOR=1 ;;
    --quiet|-q)  UI_QUIET=1 ;;
    --domain)    DEPLO_DOMAIN="${2:-}"; shift ;;
    --email)     ACME_EMAIL="${2:-}"; shift ;;
    --version)   DEPLO_VERSION="${2:-}"; shift ;;
    --ipv4)      IP_FAMILY=ipv4 ;;
    --ipv6)      IP_FAMILY=ipv6 ;;
    --log-file)  UI_LOG="${2:-}"; shift ;;
    --takeover-worker) TAKEOVER_WORKER=true; ASSUME_YES=true ;;
    --origin)   DEPLO_ORIGIN=1 ;;
    --no-userns-remap) NO_USERNS_REMAP=1 ;;
    --help|-h)   WANT_HELP=true ;;
    *)
      ui_init
      err "Unknown flag '$1'. Run with --help."
      exit 1
      ;;
  esac
  shift
done

# The transcript records the arguments, never the password among them; a re-run gets it from the environment.
LOG_ARGS=(); RERUN_ARGS=(); prev=""
for a in ${ORIG_ARGS[@]+"${ORIG_ARGS[@]}"}; do
  if [ "$prev" = --owner-password ]; then LOG_ARGS+=("<hidden>"); else LOG_ARGS+=("$a"); fi
  [ "$prev" = --owner-password ] || [ "$a" = --owner-password ] || RERUN_ARGS+=("$a")
  prev="$a"
done
ui_init ${LOG_ARGS[@]+"${LOG_ARGS[@]}"}

# Checked before anything installs: a provider's typo must not leave a half-done box.
trace_off
OWNER_ERR=""
if [ -n "$OWNER_EMAIL" ] || [ -n "$OWNER_PASSWORD" ]; then
  if [ -z "$OWNER_EMAIL" ] || [ -z "$OWNER_PASSWORD" ]; then
    OWNER_ERR="--owner-email and --owner-password go together."
  elif [[ "$OWNER_EMAIL" != ?*@?* ]]; then
    OWNER_ERR="--owner-email needs an email address."
  elif [ "${#OWNER_PASSWORD}" -lt 8 ]; then
    OWNER_ERR="--owner-password needs at least 8 characters."
  fi
fi
trace_on
if [ -n "$OWNER_ERR" ]; then err "$OWNER_ERR"; exit 1; fi

trap 'ui_cleanup' EXIT
trap 'spin_kill; printf "\n"; exit 130' INT
trap 'on_err $LINENO' ERR

# `--version v0.9.3` and `--version 0.9.3` are the same request; the image tag is
# the one without the prefix.
DEPLO_VERSION="${DEPLO_VERSION:-latest}"
DEPLO_VERSION="${DEPLO_VERSION#v}"

# No domain is the common case, and `set -u` makes every later bare read of an
# unset one fatal - the empty string is what the rest of the script branches on.
DEPLO_DOMAIN="${DEPLO_DOMAIN:-}"

$WANT_HELP && { usage; exit 0; }
