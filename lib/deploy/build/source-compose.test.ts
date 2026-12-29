import { test } from "node:test";
import assert from "node:assert/strict";

import yaml from "../../yaml";
import {
  autoComposeSkip,
  anchorSourcePaths,
  composeBuildsFromSource,
  prepareSourceCompose,
  sourceComposeDir,
  swappableEnvFile,
  writableSourceBinds,
} from "./source-compose";

type Rec = Record<string, Record<string, Record<string, unknown>>>;
const opts = { deployKey: "shop", tag: "abc123" };
const prepared = (src: string) =>
  yaml.load(prepareSourceCompose(src, opts).yaml) as Rec;
const refused = (src: string, why: RegExp) =>
  assert.throws(() => prepareSourceCompose(src, opts), why);

test("a built service is tagged with Deplo's own name, never one another stack could pull", () => {
  const out = prepareSourceCompose(
    `services:
  web:
    build: .
    image: postgres:16
  api:
    build: { context: ./api, dockerfile: Dockerfile.prod }
  db:
    image: postgres:16
`,
    opts,
  );
  const doc = yaml.load(out.yaml) as Rec;
  assert.equal(doc.services.web.image, "deplo/shop-web:abc123");
  assert.deepEqual(doc.services.web.build, { context: "." });
  assert.equal(doc.services.api.image, "deplo/shop-api:abc123");
  assert.equal(
    doc.services.db.image,
    "deplo/shop-web:abc123",
    "compose runs the build wherever its name is written, so the name follows it",
  );
  assert.ok(out.notes.some((n) => /not postgres:16/.test(n)));
});

test("published ports become exposed ones, so the domain still finds the service", () => {
  const doc = prepared(`services:
  web:
    image: nginx
    ports: ["8080:80", "127.0.0.1:9000:9000/tcp", { target: 443, published: 8443 }]
    expose: ["3000"]
`);
  assert.equal(doc.services.web.ports, undefined);
  assert.deepEqual(doc.services.web.expose, ["3000", "80", "9000/tcp", "443"]);
});

test("an env_file the repository does not ship stops being a reason to fail", () => {
  const doc = prepared(`services:
  web:
    image: nginx
    env_file: .env
  worker:
    image: nginx
    env_file: [{ path: config/worker.env, required: true }]
`);
  assert.deepEqual(doc.services.web.env_file, [
    { path: ".env", required: false },
  ]);
  assert.deepEqual(doc.services.worker.env_file, [
    { path: "config/worker.env", required: false },
  ]);
});

test("anything that reaches the server itself is refused, whoever deploys", () => {
  refused(
    `services:\n  a:\n    image: x\n    privileged: true\n`,
    /reaches outside its containers/,
  );
  refused(
    `services:\n  a:\n    image: x\n    volumes: ["/var/run/docker.sock:/var/run/docker.sock"]\n`,
    /reaches outside/,
  );
  refused(
    `services:\n  a:\n    image: x\n    volumes: ["../secrets:/s"]\n`,
    /reaches outside/,
  );
  refused(
    `services:\n  a:\n    image: x\n    volumes: ["\${DATA:-./data}:/data"]\n`,
    /reaches outside/,
  );
  refused(
    `services:\n  a:\n    image: x\n    cap_add: [SYS_ADMIN]\n`,
    /reaches outside/,
  );
  refused(
    `services:\n  a:\n    image: x\n    network_mode: host\n`,
    /reaches outside/,
  );
});

test("a build may not read or reach outside the repository", () => {
  // The host-reach gate refuses these first; the build rules behind it are the second lock.
  for (const src of [
    `services:\n  a:\n    build: ../other\n`,
    `services:\n  a:\n    build: /etc\n`,
    `services:\n  a:\n    build: { context: ., dockerfile: ../../Dockerfile }\n`,
    `services:\n  a:\n    build: { context: ., ssh: [default] }\n`,
    `services:\n  a:\n    build: { context: ., network: host }\n`,
    `services:\n  a:\n    build: { context: ., additional_contexts: ["x=../../"] }\n`,
    `services:\n  a:\n    build: { context: ., additional_contexts: ["x=oci-layout:///srv/other"] }\n`,
    `services:\n  a:\n    image: x\n    env_file: ../.env\n`,
    `secrets:\n  k:\n    file: /root/.ssh/id_rsa\nservices:\n  a:\n    image: x\n`,
  ])
    refused(
      src,
      /reaches outside its containers|outside the repository|SSH keys|own network/,
    );
  refused(`include: [other.yml]\nservices:\n  a:\n    image: x\n`, /include/);
  refused(
    `services:\n  a:\n    extends: { file: base.yml, service: web }\n`,
    /`extends` reads another file/,
  );
  refused(`services: {}\n`, /no services/);
  refused(`services: [\n`, /not valid YAML/);
});

test("a remote build context names no path on the server, so it stays", () => {
  const doc = prepared(`services:
  a:
    build: { context: "https://github.com/acme/app.git#main", cache_from: ["type=local,src=/var/cache"] }
`);
  assert.deepEqual(doc.services.a.build, {
    context: "https://github.com/acme/app.git#main",
  });
});

test("at render every path resolves inside the agent's working copy", () => {
  const dir = sourceComposeDir("shop", "./apps/web");
  assert.equal(dir, "/data/stacks/shop.src/apps/web");
  assert.equal(sourceComposeDir("shop", ""), "/data/stacks/shop.src");
  assert.equal(sourceComposeDir("shop", "./"), "/data/stacks/shop.src");
  for (const out of ["../../../etc", "a/../../../etc", "/../../../etc"])
    assert.equal(sourceComposeDir("shop", out), "/data/stacks/shop.src/etc");
  const stored = prepareSourceCompose(
    `secrets:
  k:
    file: ./secret.txt
services:
  web:
    build: { context: ., additional_contexts: { assets: ./assets, base: "docker-image://alpine" } }
    env_file: .env
`,
    opts,
  ).yaml;
  const doc = yaml.load(anchorSourcePaths(stored, dir)) as Record<string, Rec>;
  const web = (doc.services as Rec).web;
  assert.deepEqual(web.build, {
    context: "/data/stacks/shop.src/apps/web",
    additional_contexts: {
      assets: "/data/stacks/shop.src/apps/web/assets",
      base: "docker-image://alpine",
    },
  });
  assert.deepEqual(web.env_file, [
    { path: "/data/stacks/shop.src/apps/web/.env", required: false },
  ]);
  assert.equal(
    (doc.secrets as Rec).k.file,
    "/data/stacks/shop.src/apps/web/secret.txt",
  );
});

test("an env_file inside a folder another service writes is refused, unless that folder is read-only", () => {
  refused(
    `services:\n  web:\n    build: .\n    volumes: [".:/app"]\n  worker:\n    image: x\n    env_file: .env\n`,
    /reads env_file `.env` from `.\/`, which service `web` mounts writable/,
  );
  refused(
    `services:\n  db:\n    image: x\n    volumes: ["./config:/etc/app"]\n    env_file: config/db.env\n`,
    /from `.\/config`, which service `db` mounts writable/,
  );
  assert.doesNotThrow(() =>
    prepareSourceCompose(
      `services:\n  web:\n    image: x\n    volumes: ["./config:/etc/app:ro", { type: bind, source: ./data, target: /d }]\n    env_file: config/web.env\n`,
      opts,
    ),
  );
});

test("every spelling of a writable checkout folder counts, a read-only one or a volume does not", () => {
  const folders = (volumes: unknown[]) =>
    writableSourceBinds({ web: { volumes } }).map((b) => b.folder);
  assert.deepEqual(
    folders([
      ".:/app",
      ".env.d:/e",
      "./a/../b:/b",
      "./c:/c:ro,rw",
      { type: "bind", source: "config", target: "/c" },
      { type: "bind", source: ".", target: "/d", read_only: false },
      { source: "./logs/", target: "/l" },
      { type: "${T:-bind}", source: "./i", target: "/i" },
    ]),
    ["", ".env.d", "b", "c", "config", "", "logs", "i"],
  );
  assert.deepEqual(
    folders([
      "./ro:/r:ro",
      "./z:/z:z,ro",
      "data:/data",
      { type: "bind", source: "./x", target: "/x", read_only: true },
      { type: "volume", source: "data", target: "/d" },
      { type: "tmpfs", target: "/t" },
    ]),
    [],
  );
  refused(
    `services:\n  web:\n    image: x\n    volumes: [{ type: bind, source: config, target: /c }]\n    env_file: config/web.env\n`,
    /from `.\/config`, which service `web` mounts writable/,
  );
});

test("only a compose file that builds the repository's code counts for Detect automatically", () => {
  assert.equal(
    composeBuildsFromSource(
      `services:\n  web:\n    build: .\n  db:\n    image: postgres:16\n`,
    ),
    true,
  );
  assert.equal(
    composeBuildsFromSource(
      `services:\n  api:\n    build: { context: ./api }\n`,
    ),
    true,
  );
  // A dev database file, or the project's published image, deploys none of this code.
  assert.equal(
    composeBuildsFromSource(
      `services:\n  mysql:\n    image: mysql:9\n  postgres:\n    image: postgres:17\n`,
    ),
    false,
  );
  assert.equal(
    composeBuildsFromSource(
      `services:\n  app:\n    image: louislam/uptime-kuma:2\n`,
    ),
    false,
  );
  assert.equal(
    composeBuildsFromSource(
      `services:\n  app:\n    build: "https://github.com/acme/app.git#main"\n`,
    ),
    false,
  );
});

test("a label_file is refused: its labels would reach the proxy unread", () => {
  refused(
    `services:\n  web:\n    build: .\n    label_file: ./labels\n`,
    /`label_file` reads another file/,
  );
});

test("traefik labels written in the repository are dropped, other labels stay", () => {
  const out = prepareSourceCompose(
    `services:
  web:
    build: .
    labels:
      - "traefik.http.routers.x.rule=Host(\`victim.example.com\`)"
      - "com.acme.team=shop"
  api:
    build: ./api
    labels:
      traefik.enable: "true"
      com.acme.tier: api
`,
    opts,
  );
  const doc = yaml.load(out.yaml) as Rec;
  assert.deepEqual(doc.services.web.labels, ["com.acme.team=shop"]);
  assert.deepEqual(doc.services.api.labels, { "com.acme.tier": "api" });
  assert.ok(out.notes.some((n) => /traefik labels are ignored/.test(n)));
});

test("an anchor bomb is refused before it is stored", () => {
  const svc = Array.from({ length: 60 }, (_, i) => `  s${i}: *x`).join("\n");
  const big = `x: &x\n  image: nginx\n  environment: [${Array.from({ length: 400 }, (_, i) => `"K${i}=v"`).join(",")}]\nservices:\n${svc}\n`;
  assert.throws(
    () => prepareSourceCompose(big, opts),
    /docker-compose from your repository/,
  );
});

test("Detect automatically passes over a compose file it could not deploy, and says why", () => {
  assert.equal(
    autoComposeSkip("compose.yaml", `services:\n  web:\n    build: .\n`),
    null,
  );
  assert.match(
    autoComposeSkip(
      "compose.yaml",
      `services:\n  db:\n    image: postgres\n`,
    ) ?? "",
    /builds nothing from this repository/,
  );
  const refused = autoComposeSkip(
    "docker-compose.yml",
    `services:\n  app:\n    build: .\n    extra_hosts: ["host.docker.internal:host-gateway"]\n`,
  );
  assert.match(
    refused ?? "",
    /can't be deployed from the repository \(it reaches outside its containers/,
  );
  assert.match(refused ?? "", /Railpack builds the app instead/);
});

test("a refused key that is not a path is not answered with a path", () => {
  assert.throws(
    () =>
      prepareSourceCompose(
        `services:\n  app:\n    build: .\n    extra_hosts: ["h:host-gateway"]\n`,
        opts,
      ),
    (e: Error) =>
      /remove that, or paste the file/.test(e.message) &&
      !/\.\/data/.test(e.message),
  );
});

test("an env file in a written folder is found in every spelling compose takes", () => {
  for (const env_file of ["./app.env", ["app.env"], [{ path: "./app.env" }]])
    assert.deepEqual(
      swappableEnvFile({ web: { image: "x", volumes: ["./:/w"], env_file } }),
      { service: "web", file: "app.env", folder: "", writer: "web" },
    );
  assert.equal(
    swappableEnvFile({
      web: { image: "x", volumes: ["./:/w:ro"], env_file: "./app.env" },
    }),
    null,
  );
});
