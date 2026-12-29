import { test } from "node:test";
import assert from "node:assert/strict";

import {
  composeClaimsReservedName,
  inheritExtendedHostnames,
} from "./networks";

test("composeClaimsReservedName: only when it joins the shared network", () => {
  const onShared = `services:
  postgres:
    image: alpine
    networks: [deplo]
networks:
  deplo: {external: true}`;
  assert.equal(composeClaimsReservedName(onShared), "postgres");

  const ordinary = `services:
  web:
    image: nginx
  postgres:
    image: postgres:16`;
  assert.equal(composeClaimsReservedName(ordinary), null);
});

test("a reserved name is claimed by case and by `hostname:`, not only by the service name", () => {
  const onShared = (svc: string) => `services:
${svc}
networks:
  deplo: {external: true}`;

  assert.equal(
    composeClaimsReservedName(
      onShared("  Postgres:\n    image: alpine\n    networks: [deplo]"),
    ),
    "Postgres",
    "an upper-case service name is the same name",
  );
  assert.equal(
    composeClaimsReservedName(
      onShared(
        "  web:\n    image: alpine\n    hostname: postgres\n    networks: [deplo]",
      ),
    ),
    "postgres",
    "a hostname claims the name too",
  );
  for (const proxy of ["deplo-socket-proxy", "docker-socket-proxy"])
    assert.equal(
      composeClaimsReservedName(
        onShared(`  ${proxy}:\n    image: alpine\n    networks: [deplo]`),
      ),
      proxy,
      proxy,
    );
  assert.equal(
    composeClaimsReservedName("services:\n  Postgres:\n    image: alpine\n"),
    null,
    "not on the shared network",
  );
});

test("inheritExtendedHostnames follows a same-file extends chain and stops on a cycle", () => {
  const services: Record<string, Record<string, unknown>> = {
    a: { image: "x", hostname: "deplo" },
    b: { extends: "a" },
    c: { extends: { service: "b" } },
    d: { extends: { file: "other.yml", service: "a" } },
    e: { extends: "f" },
    f: { extends: "e" },
  };
  inheritExtendedHostnames(services);
  assert.equal(services.b.hostname, "deplo");
  assert.equal(services.c.hostname, "deplo");
  assert.equal(services.d.hostname, undefined);
  assert.equal(services.e.hostname, undefined);
});

test("composeClaimsReservedName: a network inherited through a same-file extends is a join", () => {
  assert.equal(
    composeClaimsReservedName(
      `services:\n  base:\n    image: x\n    networks: [deplo]\n  traefik:\n    extends: {service: base}\n    networks: [own]\nnetworks:\n  own: {}`,
    ),
    "traefik",
  );
});
