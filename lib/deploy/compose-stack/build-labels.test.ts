import { test } from "node:test";
import assert from "node:assert/strict";

import { buildDoc, type BuildSvc } from "./stack-test-helpers";

test("a service with `build:` gets the tracking labels ON THE IMAGE (build.labels)", () => {
  const doc = buildDoc(`
services:
  web:
    build:
      context: ./web
  worker:
    build: ./worker
  db:
    image: postgres:16
`) as { services: Record<string, BuildSvc> };

  const web = doc.services.web.build;
  assert.ok(web && typeof web === "object");
  assert.deepEqual(web.labels, [
    "deplo.managed=true",
    "deplo.project=p1",
    "deplo.slug=demo",
    "deplo.service=web",
  ]);

  const worker = doc.services.worker.build;
  assert.ok(worker && typeof worker === "object");
  assert.equal(worker.context, "./worker");
  assert.deepEqual(worker.labels, [
    "deplo.managed=true",
    "deplo.project=p1",
    "deplo.slug=demo",
    "deplo.service=worker",
  ]);

  assert.equal(doc.services.db.build, undefined);
});

test("existing build.labels survive (map or list) and colliding keys are replaced", () => {
  const doc = buildDoc(`
services:
  web:
    build:
      context: .
      labels:
        com.example.team: platform
        deplo.slug: stale
`) as { services: Record<string, BuildSvc> };

  const build = doc.services.web.build;
  assert.ok(build && typeof build === "object");
  assert.deepEqual(build.labels, [
    "com.example.team=platform",
    "deplo.managed=true",
    "deplo.project=p1",
    "deplo.slug=demo",
    "deplo.service=web",
  ]);
});

test("a hand-written deplo.* label never reaches the container", () => {
  const doc = buildDoc(`
services:
  web:
    image: nginx
    labels:
      - deplo.app=prj_other
      - Deplo.Preview=1
      - com.example.keep=yes
`) as { services: Record<string, { labels: string[] }> };

  const labels = doc.services.web.labels;
  assert.ok(labels.includes("com.example.keep=yes"));
  assert.ok(!labels.some((l) => /^deplo\.app=/i.test(l)));
  assert.ok(!labels.some((l) => /^deplo\.preview=/i.test(l)));
  assert.ok(labels.includes("deplo.managed=true"));
});

test("a hand-written deplo.* build label never reaches the image", () => {
  const doc = buildDoc(`
services:
  web:
    build:
      context: .
      labels:
        deplo.app: prj_other
`) as { services: Record<string, BuildSvc> };

  const build = doc.services.web.build;
  assert.ok(build && typeof build === "object");
  assert.ok(
    !(build.labels as string[]).some((l) => l.startsWith("deplo.app=")),
  );
});
