import { test } from "node:test";
import assert from "node:assert/strict";

import type { DatabaseType } from "../types/database";
import { engineVersionOf, versionBlocked } from "./version-change";

const change = (type: DatabaseType, from: string, to: string) =>
  versionBlocked(
    type,
    engineVersionOf(type, from)!,
    engineVersionOf(type, to)!,
  );

test("each engine's own rule for the files another version wrote", () => {
  assert.equal(
    change("postgres", "postgres:16-alpine", "postgres:17"),
    "never",
  );
  assert.equal(change("postgres", "postgres:17", "postgres:16"), "never");
  assert.equal(change("postgres", "postgres:9.5", "postgres:9.6.24"), "never");
  assert.equal(change("postgres", "postgres:16.1", "postgres:16.9"), null);
  assert.equal(
    change("postgres", "postgres:16-alpine", "pgvector/pgvector:pg17"),
    "never",
  );
  assert.equal(
    change("postgres", "postgres:16", "timescale/timescaledb:2.17.2-pg16"),
    null,
  );

  assert.equal(change("mysql", "mysql:8.4", "mysql:9"), null);
  assert.equal(change("mysql", "mysql:8", "mysql:9"), null);
  assert.equal(change("mysql", "mysql:8.0", "mysql:8.4"), null);
  assert.deepEqual(change("mysql", "mysql:8.0", "mysql:9.1"), { via: "8.4" });
  assert.deepEqual(change("mysql", "mysql:5.7", "mysql:8.4"), { via: "8.0" });
  assert.equal(change("mysql", "mysql:5.7", "mysql:8.0"), null);
  assert.equal(change("mysql", "mysql:9", "mysql:8.4"), "never");
  assert.equal(change("mysql", "mysql:8.4", "mysql:8.0"), "never");

  assert.equal(change("mariadb", "mariadb:10.6", "mariadb:11.4"), null);
  assert.equal(change("mariadb", "mariadb:11.4", "mariadb:10.11"), "never");

  assert.equal(change("mongodb", "mongo:6", "mongo:7.0"), null);
  assert.deepEqual(change("mongodb", "mongo:6", "mongo:8"), { via: "7" });
  assert.equal(change("mongodb", "mongo:7", "mongo:6"), "never");

  assert.equal(change("redis", "redis:7-alpine", "redis:8-alpine"), null);
  assert.equal(
    change("redis", "redis:7.4-alpine", "redis:7.2-alpine"),
    "never",
  );
  const ch = "clickhouse/clickhouse-server";
  assert.equal(change("clickhouse", `${ch}:24.8`, `${ch}:25.8`), null);
  assert.equal(change("clickhouse", `${ch}:25.8`, `${ch}:24.8`), "never");
});

test("an image that does not say its version says nothing", () => {
  for (const image of [
    "postgres",
    "postgres:latest",
    "postgres:alpine",
    "registry.example.com:5000/postgres",
    "acme/our-postgres:17",
  ])
    assert.equal(engineVersionOf("postgres", image), null, image);
  assert.deepEqual(
    engineVersionOf("postgres", "docker.io/library/postgres:17@sha256:ab"),
    { major: 17, minor: null },
  );
});
