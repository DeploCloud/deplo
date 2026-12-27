# ==============================================================================
# 6. Summary
# ==============================================================================
TOTAL=$(( SECONDS - UI_T0 ))
if [ "$FIRST_INSTALL" != true ]; then
  card_open "Deplo updated in ${TOTAL}s"
else
  card_open "Deplo installed in ${TOTAL}s"
fi
# During a takeover the way in is the side door, written now so the card can
# print it; the address itself is the same before and after.
TAKEOVER_DOOR=""
if [ -n "$TAKEOVER" ] && [ "$TAKEOVER_PAST" = 0 ]; then
  FOREIGN_LABEL="$(platform_label "$TAKEOVER")"
  TAKEOVER_DOOR="$(takeover_side_door)"
fi
# The setup link carries a 32-character key and never fits this box, and a
# truncated link is a dead one: it is printed whole under "Next" instead.
if [ -n "$TAKEOVER_DOOR" ]; then
  card_kv "Dashboard" "$PUBLIC_URL, once the machine is Deplo's"
else
  card_kv "Dashboard" "$PUBLIC_URL"
fi
[ "$USE_DOMAIN" = true ] && [ "$FALLBACK_OFF" != true ] && card_kv "Backup address" "https://$FALLBACK_HOST"
card_kv "Version" "$VERSION_LABEL"
card_kv "Data dir" "$DEPLO_DIR"
card_kv "Database" "Postgres, private network only"
card_kv "Proxy" "Traefik, ports $HTTP_PORT/$HTTPS_PORT, automatic HTTPS"
# Said either way. Omitted, a failed enrolment left a card that read like a clean
# install of something that cannot deploy anything yet.
if [ "$HOST_ENROLLED" = true ]; then
  card_kv "Server" "${HOST_NAME:-$SERVER_IP}, this machine"
else
  card_kv "Server" "NOT installed - re-run this script on this host"
fi
card_close

# The DNS, certificate and callback notes. A takeover gets them too: on a machine
# whose ports have just changed hands they matter more, not less.
closing_notes() {
  if is_ipv4 "$PANEL_HOST"; then
    note "The browser warns about the certificate: Deplo signs its own for an IP address."
    [ "$FALLBACK_OFF" = true ] || note "$FALLBACK_HOST answers too, where this network reaches it."
  elif [ "$USE_DOMAIN" = true ]; then
    note "Point $DEPLO_DOMAIN at $TARGET_IP; the certificate issues on the first request."
    [ "$FALLBACK_OFF" = true ] || note "$FALLBACK_HOST answers too, so the panel stays reachable while its DNS moves."
  else
    note "$FALLBACK_HOST already resolves to this server, so there is no DNS to set up."
    if private_generated_host "$FALLBACK_HOST"; then
      note "The browser warns about the certificate: none can issue for a private address."
    # Only true while the panel is still on its interim ports: the challenge needs
    # 80, so nothing can issue until the cutover moves them.
    elif [ "$HTTP_PORT" = 80 ]; then
      note "Its certificate issues on the first request."
    else
      note "The browser warns about the certificate: none can issue while Deplo waits"
      note "on a temporary port. It issues once Deplo takes 80 and 443."
    fi
    note "To use your own domain, re-run with --domain <your domain>."
  fi
  note "Locked out? ssh -L $PANEL_PORT:localhost:$PANEL_PORT root@$SERVER_IP, then open http://localhost:$PANEL_PORT"
  note "Lost the owner account? \`deplo recover owner <username>\` on this host."
  note "GitHub must be able to reach $PUBLIC_URL for callbacks and webhooks."
}

# A takeover writes its own "Next" - the ordinary one would tell somebody to go
# and deploy an app on a machine whose ports still belong to another panel.
if [ -n "$TAKEOVER" ]; then
  FOREIGN_LABEL="$(platform_label "$TAKEOVER")"
  if [ "$TAKEOVER_WORKER" = true ]; then
    takeover_watch
    [ "$UI_LOG" = /dev/null ] || note "Transcript: $UI_LOG"
    printf '\n'
    exit 0
  fi
  # A person's run: make sure the unit is there, say where things stand, and go.
  if takeover_unit_active; then
    ok "deplo-takeover.service is watching the dashboard"
  elif takeover_unit_install; then
    ok "deplo-takeover.service installed" "it takes the ports when the dashboard says so"
  fi
  case "$TAKEOVER_STATE" in
    ready) note "The dashboard has asked for the machine; the ports are being moved now." ;;
    done | removing) note "The ports are Deplo's; $FOREIGN_LABEL is being removed now." ;;
    *) takeover_next "$TAKEOVER_DOOR" ;;
  esac
  [ "$UI_LOG" = /dev/null ] || note "Transcript: $UI_LOG"
  printf '\n'
  exit 0
fi

printf ' %bNext%b\n' "$C_B" "$C_OFF"
if [ "$FIRST_INSTALL" = true ]; then
  printf '   1  Open %b%s%b and %s.\n' "$C_ACC" "$(first_url)" "$C_OFF" "$(first_action)"
  printf '   2  Connect a repository from Settings > Git.\n'
  printf '   3  Deploy your first app.\n\n'
else
  printf '   Open %b%s%b - your apps kept running throughout.\n\n' "$C_ACC" "$PUBLIC_URL" "$C_OFF"
  # An update is exactly when somebody is re-running this to find the setup link
  # they lost - but only while there is still an account to create.
  setup_pending && note "No account yet? Create it at $(setup_url)"
fi

closing_notes
[ "$UI_LOG" = /dev/null ] || note "Transcript: $UI_LOG"
printf '\n'
