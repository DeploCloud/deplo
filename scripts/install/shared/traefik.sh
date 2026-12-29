# The proxy stack every host runs, for the caller to write; $1 holds acme.json on the host.
# The panel's own blocks come in TRAEFIK_*, empty on a server; no ACME_EMAIL, no contact.
# container_name is how the agent knows OUR proxy: without it the panel's settings go read-only.
traefik_compose() {
# Pinned, and never v3.3 or older: Docker Engine 29 raised the minimum API to 1.40, which Traefik <=3.3 cannot negotiate.
cat <<YAML
services:
  traefik:
    image: traefik:v3.8.3
    container_name: deplo-traefik
${TRAEFIK_USERNS:-}
    restart: unless-stopped
    logging:
      driver: local
      options:
        max-size: 20m
        max-file: "5"
    depends_on:
      - deplo-socket-proxy
    command:
      - --providers.docker=true
      - --providers.docker.endpoint=tcp://deplo-socket-proxy:2375
      - --providers.docker.exposedbydefault=false
      - --providers.docker.network=deplo
${TRAEFIK_FILE_PROVIDER:-}
${TRAEFIK_ACCESS_LOG:-}
      - --entrypoints.web.address=:80
      - --entrypoints.web.http.redirections.entrypoint.to=websecure
      - --entrypoints.web.http.redirections.entrypoint.scheme=https
      # Temporary: a browser remembers a 301, and one it met while an app served
      # over plain HTTP was down would keep it on an https nothing answers.
      - --entrypoints.web.http.redirections.entrypoint.permanent=false
      # Pinned BELOW the routes on :80. A Traefik entrypoint redirection is a
      # router of its own at a priority nothing can outrank (measured: a route at
      # MaxInt32 still gets the 301), so without this every plain-HTTP route on
      # this host is answered with a redirect to an https it has no certificate
      # for - the panel when its HTTPS is off, and EVERY app domain on the \`none\`
      # certificate provider, which is the default a new domain is born with.
      # A host with no route of its own still redirects, which is the job.
      - --entrypoints.web.http.redirections.entrypoint.priority=1
      - --entrypoints.websecure.address=:443
      # No ceiling on a request body: Traefik's 60s read timeout cut off every
      # upload slower than that, whatever its size (a backup restore, an archive).
      - --entrypoints.web.transport.respondingtimeouts.readtimeout=0
      - --entrypoints.websecure.transport.respondingtimeouts.readtimeout=0
      - --certificatesresolvers.letsencrypt.acme.httpchallenge=true
      - --certificatesresolvers.letsencrypt.acme.httpchallenge.entrypoint=web
      # The RESOLVED address, not \${ACME_EMAIL}: the panel reads this file back to
      # show and edit the certificate contact, and a variable it cannot expand
      # was displayed literally.
${ACME_EMAIL:+      - --certificatesresolvers.letsencrypt.acme.email=$ACME_EMAIL}
      - --certificatesresolvers.letsencrypt.acme.storage=/acme/acme.json
      - --certificatesresolvers.letsencrypt.acme.keytype=EC256
    ports:
      - "${PROXY_BIND:-}${HTTP_PORT:-80}:80"
      - "${PROXY_BIND:-}${HTTPS_PORT:-443}:443"
    volumes:
      - $1:/acme
${TRAEFIK_ACCESS_LOG_MOUNT:-}
${TRAEFIK_CERT_MOUNT:-}
    networks:
      - deplo
      - deplo-socket
${TRAEFIK_CONFIG_MOUNT:-}
  # Traefik reads the container labels it routes on THROUGH this, instead of
  # holding /var/run/docker.sock itself. A \`:ro\` mount would not have helped:
  # read-only is about the socket FILE, while the API behind it stays complete,
  # so any code execution inside the internet-facing proxy is root on the host.
  # This filter is the actual boundary - GET-only (POST=0), and only the four
  # endpoints the docker provider reads.
  deplo-socket-proxy:
    image: tecnativa/docker-socket-proxy:3.4@sha256:4b1720d61e834edd1045a6ea10ed1695d86a61b9e84ea4a4fd07069298cc8fd2
${TRAEFIK_USERNS:-}
    restart: unless-stopped
    logging:
      driver: local
      options:
        max-size: 20m
        max-file: "5"
    environment:
      - CONTAINERS=1
      - NETWORKS=1
      - EVENTS=1
      - VERSION=1
      - POST=0
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
    networks:
      - deplo-socket
${TRAEFIK_TUNNEL_SERVICE:-}
${TRAEFIK_DNS_TUNNEL_SERVICES:-}
${TRAEFIK_PANEL_CONFIG:-}
networks:
  deplo:
    external: true
  # Its own internal leg: a socket proxy an app could reach would let it enumerate
  # every other team's containers, environment included. Apps are on their own
  # Environment's network now, but Traefik sits on ALL of them and resolves this
  # proxy BY NAME, so whoever answers that name writes the routing table - which is
  # why the name stays reserved (RESERVED_SHARED_NETWORK_NAMES).
  deplo-socket:
    internal: true
YAML
}
