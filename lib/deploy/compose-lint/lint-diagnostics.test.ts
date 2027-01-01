import { test } from "node:test";
import assert from "node:assert/strict";

import { createTranslator } from "next-intl";

import { DEFAULT_BRAND, setCurrentBrand } from "../../branding/current";
import { messagesFor } from "../../i18n/catalog";
import { needsHostAccess } from "./diagnostics";
import { lintCompose } from "./lint";

test("every message names the brand it is given, and the instance's own on the server", () => {
  const sources = [
    "version: '3'",
    `services:
  postgres:
    image: deplo/x:1
    container_name: x
    network_mode: bridge
    networks:
      deplo:
        aliases: [db]
    volumes: ["$DATA:/a", "./conf:/b", "/srv:/c"]
  job:
    image: $IMAGE
  web:
    extends:
      file: other.yml
      service: web
`,
  ];
  const text = (brand?: string) =>
    sources
      .flatMap((s) => lintCompose(s, brand))
      .map((d) => d.message)
      .join("\n");
  assert.equal(text().match(/\bDeplo\b/g)?.length, 13);
  assert.equal(text("Acme Cloud").match(/Acme Cloud/g)?.length, 13);
  assert.doesNotMatch(text("Acme Cloud"), /\bDeplo\b/);
  setCurrentBrand({ ...DEFAULT_BRAND, name: "Acme Cloud" });
  try {
    assert.equal(text(), text("Acme Cloud"));
  } finally {
    setCurrentBrand(DEFAULT_BRAND);
  }
});

test("a reserved service name and a network alias are warned about, not silently handled", () => {
  const diags = lintCompose(
    [
      "services:",
      "  deplo:",
      "    image: nginx:1.27",
      "  api:",
      "    image: nginx:1.27",
      "    networks:",
      "      deplo:",
      "        aliases:",
      "          - postgres",
    ].join("\n"),
  );
  const rules = diags.map((d) => d.rule);
  assert.ok(
    rules.includes("reserved-service-name"),
    "a service named `deplo` deploys nowhere the moment it gets a domain",
  );
  assert.ok(
    rules.includes("network-aliases-dropped"),
    "the alias is removed at render time, so saying nothing is how it goes missing",
  );
  assert.equal(
    diags
      .filter(
        (d) =>
          d.rule === "reserved-service-name" ||
          d.rule === "network-aliases-dropped",
      )
      .every((d) => d.severity === "warning"),
    true,
  );
});

test("an ordinary stack collects neither warning", () => {
  const rules = lintCompose(
    "services:\n  web:\n    image: nginx:1.27\n    networks:\n      - default\n",
  ).map((d) => d.rule);
  assert.equal(rules.includes("reserved-service-name"), false);
  assert.equal(rules.includes("network-aliases-dropped"), false);
});

test("an alias on a network of the stack's own stays, so nothing is said", () => {
  const rules = lintCompose(
    "services:\n  web:\n    image: nginx:1.27\n    networks:\n      backend:\n        aliases: [cache]\nnetworks:\n  backend: {}\n",
  ).map((d) => d.rule);
  assert.equal(rules.includes("network-aliases-dropped"), false);
});

test("lint: the ./ note says a missing path is created, as a file or a folder", () => {
  const diags = lintCompose(`services:
  web:
    image: nginx
    volumes:
      - ./config.yml:/app/config.yml
`);
  const note = diags.find((d) => d.rule === "bind-mount-files-note");
  assert.ok(note, "the note is emitted");
  assert.match(note.message, /creates it there if it is missing/);
  assert.match(note.message, /as a file when the name looks like one/);
});

test("a stack that reaches the server is flagged before it is deployed", () => {
  const socket = lintCompose(`services:
  kuma:
    image: louislam/uptime-kuma:2
    volumes:
      - kuma-data:/app/data
      - /var/run/docker.sock:/var/run/docker.sock
volumes:
  kuma-data:
`);
  assert.equal(needsHostAccess(socket), true);

  const privileged = lintCompose(`services:
  app:
    image: alpine:3
    privileged: true
`);
  assert.equal(needsHostAccess(privileged), true);

  const plain = lintCompose(`services:
  web:
    image: nginx:alpine
`);
  assert.equal(needsHostAccess(plain), false);
});

test("publishing 53 on every address is warned about, an explicit address is not", () => {
  const rulesFor = (entry: string) =>
    lintCompose(
      [
        "services:",
        "  dns:",
        "    image: coredns/coredns:1.11.3",
        "    ports:",
        `      - ${entry}`,
      ].join("\n"),
    ).map((d) => d.rule);

  for (const entry of ['"53:53/udp"', '"0.0.0.0:53:53"', '"53:53/tcp"']) {
    assert.ok(
      rulesFor(entry).includes("dns-port-unbound"),
      `${entry} claims 127.0.0.53 and every container stops resolving`,
    );
  }
  for (const entry of ['"[::]:53:53/udp"', '":::53:53"']) {
    assert.ok(
      rulesFor(entry).includes("dns-port-unbound"),
      `${entry} is every address too, spelled in IPv6`,
    );
  }
  for (const entry of ['"203.0.113.10:53:53/udp"', '"8080:80"', '"53"']) {
    assert.ok(
      !rulesFor(entry).includes("dns-port-unbound"),
      `${entry} leaves the machine's resolver alone`,
    );
  }

  const long = (hostIp: string) =>
    lintCompose(
      [
        "services:",
        "  dns:",
        "    image: coredns/coredns:1.11.3",
        "    ports:",
        "      - target: 53",
        "        published: 53",
        "        protocol: udp",
        ...(hostIp ? [`        host_ip: "${hostIp}"`] : []),
      ].join("\n"),
    );
  for (const hostIp of ["", "::"]) {
    const hit = long(hostIp).find((d) => d.rule === "dns-port-unbound");
    assert.equal(hit?.severity, "warning", `long syntax, host_ip "${hostIp}"`);
  }
  assert.ok(
    !long("203.0.113.10").some((d) => d.rule === "dns-port-unbound"),
    "an explicit address in the long syntax is fine too",
  );
});

test("IPv6, empty-host-port and sctp mappings are valid, not flagged", () => {
  const rulesFor = (entry: string) =>
    lintCompose(
      [
        "services:",
        "  app:",
        "    image: nginx",
        "    ports:",
        `      - ${entry}`,
      ].join("\n"),
    ).map((d) => d.rule);
  for (const entry of [
    '"[::1]:8080:80"',
    '"::1:8080:80"',
    '"[2001:db8::1]:443:443/tcp"',
    '"127.0.0.1::80"',
    '"8080:80/sctp"',
    '"8000-8005:8000-8005"',
  ])
    assert.ok(!rulesFor(entry).includes("port-mapping"), entry);
  for (const entry of [
    '"8080:80/http"',
    '"web:80"',
    '"1.2.3.4:80"',
    '"[::]:80"',
  ])
    assert.ok(rulesFor(entry).includes("port-mapping"), entry);
});

test("a service that extends one with an image needs none of its own", () => {
  const missing = (yaml: string) =>
    lintCompose(yaml).filter((d) => d.rule === "no-image-or-build").length;
  const base = "services:\n  base:\n    image: nginx\n  worker:\n";
  assert.equal(missing(`${base}    extends:\n      service: base\n`), 0);
  assert.equal(missing(`${base}    command: run\n`), 1);
});

test("the panel's text of every rule is what the lint says in English", () => {
  const sources = [
    "",
    "services:\n\tweb: {}",
    "services: [a",
    "- a",
    "version: '3'",
    "services: a",
    "services: {}",
    "include: other.yml\nservices:\n  web: 3",
    `services:
  postgres:
    image: deplo/x:1
    container_name: x
    network_mode: bridge
    networks:
      deplo:
        aliases: [db]
    privileged: true
    restart: sometimes
    depends_on: [gone]
    volumes: ["$DATA:/a", "./conf:/b", "../up:/d", "/srv:/c"]
    ports: ["53:53/udp", "nope"]
  job:
    image: $IMAGE
    labels: ["traefik.a=1", "traefik.b=1", "traefik.c=1", "traefik.d=1", "traefik.e=1"]
  shapes:
    depends_on: 3
    environment: 3
    networks: 3
    labels: 3
    volumes: a
    ports: a
  built:
    build: /srv/app
    network_mode: host
    networks: [outside]
  one:
    image: nginx:1
    labels: ["traefik.a=1"]
  many:
    image: nginx:1
    deploy: { replicas: 2 }
    volumes: ["data:/a"]
  free:
    image: nginx:1
    deploy: { replicas: 2 }
volumes:
  data:
  other: { external: true }
networks:
  outside: { external: true }
secrets:
  key: { file: /etc/key }
`,
    `services:
  db:
    image: redis:7
    volumes: ["data:/a"]
  web:
    image: nginx:1
    deploy: { replicas: 2 }
volumes:
  data:
`,
  ];
  const messages = messagesFor("en");
  const t = createTranslator({
    locale: "en",
    messages,
    namespace: "app.composeLint.rules",
  });
  const seen = new Set<string>();
  for (const d of sources.flatMap((s) => lintCompose(s))) {
    seen.add(d.rule);
    assert.equal(t(d.rule as "empty", d.params as never), d.message, d.rule);
  }
  assert.deepEqual(
    [...seen].sort(),
    Object.keys(messages.app.composeLint.rules).sort(),
  );
});
