# ==============================================================================
# 2. Agent binary (checksum-verified before it ever runs, P2)
# ==============================================================================
phase "Agent"

# Pick the release asset for this host's architecture. The release publishes
# linux/amd64 and linux/arm64; anything else has no binary and we stop early.
case "$(uname -m)" in
  x86_64|amd64)        AGENT_BIN_URL="$AGENT_URL_AMD64"; AGENT_SHA256="$AGENT_SHA256_AMD64" ;;
  aarch64|arm64)       AGENT_BIN_URL="$AGENT_URL_ARM64"; AGENT_SHA256="$AGENT_SHA256_ARM64" ;;
  *)
    err "Unsupported architecture '$(uname -m)' - the Deplo agent ships linux/amd64 and linux/arm64 only."
    exit 1
    ;;
esac
if [ -z "$AGENT_BIN_URL" ] || [ -z "$AGENT_SHA256" ]; then
  err "The latest agent release has no binary for this architecture ($(uname -m))."
  note "Pick a host with linux/amd64 or linux/arm64, or wait for a release that includes it."
  exit 1
fi

spin_start "Downloading the Deplo agent v$AGENT_VERSION ($(uname -m))"
TMP="$(mktemp)"
curl -fsSL "$AGENT_BIN_URL" -o "$TMP" </dev/null 2>&9
GOT="$(sha256sum "$TMP" | awk '{print $1}')"
if [ "$GOT" != "$AGENT_SHA256" ]; then
  rm -f "$TMP"
  spin_err "Agent binary checksum mismatch"
  note "Expected $AGENT_SHA256"
  note "Got      $GOT"
  note "Refusing to run an unverified binary."
  exit 1
fi
install -m 0755 "$TMP" "$AGENT_BIN"
rm -f "$TMP"
spin_ok "Agent v$AGENT_VERSION installed" "checksum verified"

# 3. Data dir --------------------------------------------------------------
mkdir -p "$AGENT_DATA"
chmod 700 "$AGENT_DATA"

# A reinstall means a fresh bootstrap, but the agent skips it while old mTLS materials are on
# disk and would serve a certificate the panel no longer pins. Clear them, the link state they
# belonged to, and the network key and leader state: a copy must not speak as the server it was copied from.
clear_old_materials() {
  if [ -e "$AGENT_DATA/agent.crt" ] || [ -e "$AGENT_DATA/agent.key" ] || [ -e "$AGENT_DATA/ca.crt" ]; then
    step "Existing agent materials found - clearing them for a fresh bootstrap"
    systemctl stop deplo-agent >&9 2>&9 || true
    rm -f "$AGENT_DATA/agent.crt" "$AGENT_DATA/agent.key" "$AGENT_DATA/ca.crt" \
      "$AGENT_DATA/link-addresses.json" "$AGENT_DATA/no-listener" "$AGENT_DATA/identity-in-use" \
      "$AGENT_DATA/cluster-mesh.json"
    rm -rf "$AGENT_DATA/cluster/leader"
    ok "Old materials cleared" "the agent will re-provision with the new token"
  fi
}
clear_old_materials

# 3a-bis. The platform's `deplo` network -------------------------------------
# NOT where apps go - since ADR-0028 each Environment owns its own network and the
# agent creates that one itself, on both Deploy and Reroute. This is the network
# TRAEFIK sits on, declared `external: true` in the stack written below, so it has
# to exist before the proxy comes up. It used to be created only inside the Traefik
# branch, and a host that already runs a reverse proxy (which is every host anyone
# MIGRATES from) skips that branch and never got one.
if [ "$IMPORT_ONLY" = "1" ]; then
  skip "Migration source: skipping the 'deplo' network (no proxy is installed here)"
else
  # shellcheck disable=SC2046
  docker network inspect deplo >/dev/null 2>&1 || docker network create $(ipv6_net_flag) deplo >&9 2>&9 || true
  ensure_networks_ipv6
fi
