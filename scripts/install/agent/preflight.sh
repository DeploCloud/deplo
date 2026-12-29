# ==============================================================================
# 0. Preflight
# ==============================================================================
# Everything knowable before the host is touched. The expensive mistake this
# catches is a control plane that cannot be reached: the agent would install
# cleanly, call home into the void, and the server would sit at "offline"
# forever with nothing on this box saying why.
phase "Preflight"

PF_FAIL=0
PF_WARN=0
pf_fail() { PF_FAIL=$((PF_FAIL + 1)); err "$1"; [ -n "${2:-}" ] && note "$2"; return 0; }
pf_warn() { PF_WARN=$((PF_WARN + 1)); warn "$1"; [ -n "${2:-}" ] && note "$2"; return 0; }

if [ "$(id -u)" -ne 0 ]; then
  err "The agent is a system service, so this has to run as root."
  note "Copy the command from the dashboard - it already carries sudo."
  exit 1
fi

OS_NAME="$( . /etc/os-release 2>/dev/null && printf '%s %s' "${NAME:-Linux}" "${VERSION_ID:-}" || true )"
case "$(uname -m)" in
  x86_64|amd64|aarch64|arm64) ok "${OS_NAME:-Linux} on $(uname -m)" ;;
  *) pf_fail "Unsupported architecture '$(uname -m)'." "The Deplo agent ships linux/amd64 and linux/arm64 only." ;;
esac

MISSING=""
for bin in curl sha256sum systemctl; do
  command -v "$bin" >/dev/null 2>&1 || MISSING="$MISSING $bin"
done
if [ -n "$MISSING" ]; then
  pf_fail "Missing required tool(s):$MISSING." "Install them with this system's package manager and re-run."
else
  ok "curl, sha256sum and systemd present"
fi

DISK_GB="$(df -PBG / 2>/dev/null | awk 'NR==2 {gsub("G","",$4); print $4}' || true)"
if [ "${DISK_GB:-0}" -ge 30 ]; then ok "Disk: ${DISK_GB} GB free on /"
elif [ "${DISK_GB:-0}" -ge 5 ]; then pf_warn "${DISK_GB} GB free on /." "Images and build caches grow fast; 30 GB is the recommended minimum."
else pf_fail "Only ${DISK_GB:-0} GB free on /." "Free some space and re-run."; fi

# An agent here that answers to ANOTHER panel would be taken over by this install, and
# removed again when the migration finishes. Prints that panel's host, or nothing.
foreign_agent_panel() {
  local had="" mine
  if [ -f "$AGENT_DATA/bootstrap.env" ]; then
    had="$(sed -n 's/^DEPLO_BOOTSTRAP_URL=//p' "$AGENT_DATA/bootstrap.env" | tail -n1)"
  fi
  if [ -z "$had" ]; then
    [ -e "$AGENT_DATA/ca.crt" ] && printf 'an earlier install'
    return 0
  fi
  # An IPv6 host keeps its brackets: cut at the first colon, every one would start "[2a".
  had="${had#*://}"; had="${had%%/*}"
  case "$had" in \[*) had="${had%%]*}]" ;; *) had="${had%%:*}" ;; esac
  mine="${URL#*://}"; mine="${mine%%/*}"
  case "$mine" in \[*) mine="${mine%%]*}]" ;; *) mine="${mine%%:*}" ;; esac
  [ "$had" = "$mine" ] || printf '%s' "$had"
}

# Hosting only (DEP-287): the hosting settings give Docker a fresh store, so a new server starts without
# containers. A reinstall, and a re-run for the same Deplo, keep what they have; --force does not skip this.
refuse_used_docker() {
  { [ "$HOSTING" = 1 ] && [ "$STORAGE_ONLY" != 1 ] && [ "$IMPORT_ONLY" != 1 ]; } || return 0
  [ "${DEPLO_REINSTALL:-}" != 1 ] || return 0
  command -v docker >/dev/null 2>&1 || return 0
  if grep -q '^DEPLO_BOOTSTRAP_URL=' "$AGENT_DATA/bootstrap.env" 2>/dev/null && [ -z "$(foreign_agent_panel)" ]; then
    return 0
  fi
  local all found said
  if ! all="$(docker ps -a --format '{{.ID}} {{.Label "com.docker.compose.project.working_dir"}}' 2>/dev/null)"; then
    # The Docker check below reports it.
    [ "$CHECK_ONLY" != true ] || return 0
    err "Docker is installed but its daemon is not answering, so its containers cannot be counted."
    note "Nothing was changed. Start it and re-run: systemctl start docker"
    exit 1
  fi
  # What an interrupted first run left: Deplo's own proxy, and the DNS cache older installs had.
  found="$(printf '%s\n' "$all" | awk -v a="$AGENT_DATA/traefik" -v b="$AGENT_DATA/dns-cache" 'NF && $2 != a && $2 != b { n++ } END { print n + 0 }')"
  [ "$found" != 0 ] || return 0
  said="Docker on this server already has $found container(s): a hosting Deplo needs a clean server."
  if [ "$CHECK_ONLY" = true ]; then
    pf_fail "$said" "Add a server without containers."
    return 0
  fi
  err "$said"
  note "Nothing was changed. Add a server without containers."
  exit 1
}
refuse_used_docker

# Address kind -----------------------------------------------------------------
# Picks how Docker is set up here, never this server's generated addresses: the
# dashboard decides those (Settings > Servers > Advanced).
FAMILY_FLAG="$IP_FAMILY"
case "${IP_FAMILY:-}" in
  "" | ipv4 | ipv6) ;;
  *) pf_fail "'$IP_FAMILY' is not a kind of address." "Use --ipv4 or --ipv6."; FAMILY_FLAG=""; IP_FAMILY="" ;;
esac
if ! resolve_ip_family; then
  [ -z "$FAMILY_FLAG" ] || pf_fail \
    "This server has no $([ "$FAMILY_FLAG" = ipv6 ] && echo IPv6 || echo IPv4) address the internet can reach, so --$FAMILY_FLAG cannot be used." \
    "Leave the flag out and the installer uses the kind this server has."
  IP_FAMILY=""
  resolve_ip_family || true
fi
if [ "$IPV6_ONLY" = true ]; then
  ok "Address: $HOST_V6" "IPv6 only"
elif [ -n "$HOST_V4" ]; then
  ok "Address: $HOST_V4" "${HOST_V6:+and $HOST_V6}"
fi
# The panel and the agent's own download may both be IPv4-only, so NAT64 goes first.
if [ "$IPV6_ONLY" = true ] && [ "$CHECK_ONLY" != true ]; then
  ensure_nat64 || PF_FAIL=$((PF_FAIL + 1))
fi

# The control plane, before anything is installed ------------------------------
case "$URL" in
  http://*|https://*) : ;;
  *) pf_fail "'$URL' is not a control-plane URL." "It must start with http:// or https://. Copy the command from the dashboard." ;;
esac
# The status code, not `curl -f`: "nothing answered" and "answered, but not with
# a healthy panel" send the operator to two different places, and collapsing them
# into one message costs an hour of looking at the wrong thing. %{http_code} is
# 000 only when no HTTP response came back at all.
spin_start "Reaching the control plane at $URL"
CP_CODE="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 10 "$URL/api/health" </dev/null 2>&9 || true)"
ui_log "  reach $URL/api/health -> ${CP_CODE:-none}"
case "${CP_CODE:-000}" in
  2*) spin_ok "Control plane reachable at $URL" ;;
  "" | 000)
    # A panel on a certificate it signed itself (every panel mid-takeover) answers
    # 000 to a verifying curl, which is a different problem from an address that
    # is not there. The agent pins the fingerprint this command carries instead.
    CP_CODE="$(curl -sSk -o /dev/null -w '%{http_code}' --max-time 10 "$URL/api/health" </dev/null 2>&9 || true)"
    ui_log "  reach -k $URL/api/health -> ${CP_CODE:-none}"
    case "${CP_CODE:-000}" in
      2*)
        spin_ok "Control plane reachable at $URL" "its certificate does not verify"
        if [ -n "$FINGERPRINT" ]; then
          note "Deplo signed that certificate itself. The agent pins the fingerprint in"
          note "this command, so it provisions anyway."
        else
          pf_warn "Its certificate does not verify and this command carries no fingerprint." \
            "Copy the command again from Settings > Servers - the dashboard adds one."
        fi
        ;;
      *)
        spin_kill
        pf_fail "Cannot reach $URL from this host." \
          "The agent provisions itself by calling out to that address. Check DNS, egress and any firewall."
        ;;
    esac
    ;;
  *)
    spin_kill
    pf_fail "$URL answered HTTP $CP_CODE, which is not a healthy control plane." \
      "The address is reachable, so check it is the panel's own URL and that the panel has finished starting."
    ;;
esac

# Docker, per role -------------------------------------------------------------
if [ "$STORAGE_ONLY" = "1" ]; then
  skip "Storage-only server: Docker is not needed here"
elif command -v docker >/dev/null 2>&1; then
  if docker info >/dev/null 2>&1; then ok "Docker $(docker --version 2>/dev/null | awk '{print $3}' | tr -d ,), daemon responding"
  else pf_fail "Docker is installed but its daemon is not answering." "Start it: systemctl start docker"; fi
elif [ "$IMPORT_ONLY" = "1" ]; then
  pf_fail "Docker is not installed on this host, so there are no volumes to import."
else
  step "Docker is not installed - the installer will add it"
fi

if [ "$IMPORT_ONLY" = "1" ]; then
  FOREIGN_PANEL="$(foreign_agent_panel)"
  [ -z "$FOREIGN_PANEL" ] || pf_fail "This machine already runs Deplo's agent for another Deplo ($FOREIGN_PANEL)." "Move it from that Deplo's own address with one of its API tokens instead - nothing needs installing here."
fi

# One machine, one server: caught here on the machine, never by its address (ADR-0050). A reinstall of the
# same server says so, and a machine the panel refused as a copy of another gets its own identity.
second_install_check() {
  [ "$IMPORT_ONLY" != "1" ] && [ "${DEPLO_REINSTALL:-}" != "1" ] && [ -e "$AGENT_DATA/agent.crt" ] || return 0
  if [ -e "$AGENT_DATA/identity-in-use" ]; then
    ok "This machine is a copy of another server" "it gets its own identity"
  else
    pf_fail "This machine is already connected to Deplo as a server." \
      "Installing a new server here disconnects that one. To reinstall its agent, use Reinstall on that server's page in Deplo. If this machine is a copy of another server, re-run with --force."
  fi
}
second_install_check

blank
if [ "$PF_FAIL" -gt 0 ]; then
  err "Preflight found $PF_FAIL blocking $(plural "$PF_FAIL" problem) and $PF_WARN $(plural "$PF_WARN" warning)."
  if [ "$CHECK_ONLY" != true ] && [ "$FORCE" != true ]; then
    note "Fix them and re-run, or pass --force to install the agent anyway."
    exit 1
  fi
elif [ "$PF_WARN" -gt 0 ]; then
  warn "Preflight passed with $PF_WARN $(plural "$PF_WARN" warning)."
else
  ok "Preflight passed."
fi
if [ "$CHECK_ONLY" = true ]; then
  blank
  note "Nothing was changed. Re-run without --check to install the agent."
  exit $([ "$PF_FAIL" -gt 0 ] && echo 1 || echo 0)
fi
