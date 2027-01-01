import { test } from "node:test";
import assert from "node:assert/strict";

import { buildComposeStack } from "./render";
import {
  buildDoc,
  route,
  topVolumes,
  vol,
  volsOf,
  type Svc,
} from "./stack-test-helpers";

test("`./<x>` sources rewrite to the project's files dir; named/flags preserved", () => {
  const doc = buildDoc(
    `
services:
  web:
    image: nginx
    volumes:
      - ./config.toml:/etc/app/config.toml
      - ./nested/dir:/data:ro
      - appdata:/var/lib/app
`,
    { filesDir: "/srv/stacks/files/demo" },
  );
  const vols = volsOf(doc.services.web as Svc & { volumes?: unknown });
  assert.ok(
    vols.includes("/srv/stacks/files/demo/config.toml:/etc/app/config.toml"),
  );
  assert.ok(vols.includes("/srv/stacks/files/demo/nested/dir:/data:ro"));
  assert.ok(vols.includes("appdata:/var/lib/app"));
});

test("a `..` escape source is NOT rewritten (left for the host-bind gate to block)", () => {
  const doc = buildDoc(
    `
services:
  web:
    image: nginx
    volumes:
      - ../sibling/data:/data
`,
    { filesDir: "/srv/stacks/files/demo" },
  );
  const vols = volsOf(doc.services.web as Svc & { volumes?: unknown });
  assert.ok(vols.includes("../sibling/data:/data"));
});

test("an absolute host source is NOT rewritten", () => {
  const doc = buildDoc(
    `
services:
  web:
    image: nginx
    volumes:
      - /srv/host/data:/data
`,
    { filesDir: "/srv/stacks/files/demo" },
  );
  const vols = volsOf(doc.services.web as Svc & { volumes?: unknown });
  assert.ok(vols.includes("/srv/host/data:/data"));
});

test("a named volume mounts into the stack's DEFAULT service and pins its host name", () => {
  const doc = buildDoc(
    `
services:
  web:
    image: nginx
    ports:
      - "8080:80"
  db:
    image: postgres
`,
    { volumes: [vol({ name: "uploads", mountPath: "/app/uploads" })] },
  );
  assert.deepEqual(volsOf(doc.services.web as Svc & { volumes?: unknown }), [
    "uploads:/app/uploads",
  ]);
  assert.deepEqual(volsOf(doc.services.db as Svc & { volumes?: unknown }), []);
  assert.deepEqual(topVolumes(doc), {
    uploads: { name: "deplo-demo-uploads" },
  });
});

test("a one-letter volume is not taken for a Windows drive", () => {
  const doc = buildDoc(`services:\n  web:\n    image: nginx\n`, {
    volumes: [vol({ name: "d", mountPath: "/d" })],
  });
  assert.deepEqual(volsOf(doc.services.web as Svc & { volumes?: unknown }), [
    "deplo-demo-d:/d",
  ]);
  assert.deepEqual(topVolumes(doc), {
    "deplo-demo-d": { name: "deplo-demo-d" },
  });
});

test("a volume with no service named stays where it always landed", () => {
  const doc = buildDoc(
    `
services:
  db:
    image: postgres:17
  web:
    image: nginx
`,
    {
      domainRoutes: [route("demo.1.2.3.4.deplo.site", "web", 80)],
      volumes: [vol({ name: "data", mountPath: "/data" })],
    },
  );
  assert.deepEqual(volsOf(doc.services.db as Svc & { volumes?: unknown }), [
    "data:/data",
  ]);
  assert.deepEqual(volsOf(doc.services.web as Svc & { volumes?: unknown }), []);
});

test("a volume mounts into the service it names, read-only flag included", () => {
  const doc = buildDoc(
    `
services:
  web:
    image: nginx
  db:
    image: postgres
`,
    {
      volumes: [
        vol({
          name: "pgdata",
          service: "db",
          mountPath: "/var/lib/postgresql/data",
        }),
        vol({
          id: "vol_2",
          name: "seed",
          service: "db",
          mountPath: "/seed",
          readOnly: true,
        }),
      ],
    },
  );
  assert.deepEqual(volsOf(doc.services.db as Svc & { volumes?: unknown }), [
    "pgdata:/var/lib/postgresql/data",
    "seed:/seed:ro",
  ]);
  assert.deepEqual(volsOf(doc.services.web as Svc & { volumes?: unknown }), []);
});

test("the service's OWN mount at that path wins (existing-wins)", () => {
  const doc = buildDoc(
    `
services:
  web:
    image: nginx
    volumes:
      - authored:/data
`,
    { volumes: [vol({ name: "data", mountPath: "/data" })] },
  );
  assert.deepEqual(volsOf(doc.services.web as Svc & { volumes?: unknown }), [
    "authored:/data",
  ]);
  assert.deepEqual(topVolumes(doc), {});
});

test("app-file and host volumes render as binds, with no top-level entry", () => {
  const doc = buildDoc(
    `
services:
  web:
    image: nginx
`,
    {
      filesDir: "/srv/stacks/files/demo",
      volumes: [
        vol({
          id: "vol_1",
          type: "app",
          name: "conf",
          projectPath: "config.toml",
          mountPath: "/etc/app/config.toml",
        }),
        vol({
          id: "vol_2",
          type: "host",
          name: "media",
          hostPath: "/srv/media",
          mountPath: "/media",
        }),
      ],
    },
  );
  assert.deepEqual(volsOf(doc.services.web as Svc & { volumes?: unknown }), [
    "/srv/stacks/files/demo/config.toml:/etc/app/config.toml",
    "/srv/media:/media",
  ]);
  assert.deepEqual(topVolumes(doc), {});
});

test("a host bind's propagation reaches the injected mount line", () => {
  const doc = buildDoc(
    `
services:
  web:
    image: nginx
`,
    {
      volumes: [
        vol({
          id: "vol_1",
          type: "host",
          name: "neon",
          hostPath: "/srv/neon",
          mountPath: "/srv/neon",
          propagation: "rslave",
        }),
      ],
    },
  );
  assert.deepEqual(volsOf(doc.services.web as Svc & { volumes?: unknown }), [
    "/srv/neon:/srv/neon:rslave",
  ]);
});

test("a top-level key the compose already uses is not clobbered", () => {
  const doc = buildDoc(
    `
services:
  web:
    image: nginx
volumes:
  data:
    external: true
`,
    { volumes: [vol({ name: "data", mountPath: "/data" })] },
  );
  const top = topVolumes(doc);
  assert.deepEqual(top.data, { external: true });
  assert.deepEqual(top["data-2"], { name: "deplo-demo-data" });
  assert.deepEqual(volsOf(doc.services.web as Svc & { volumes?: unknown }), [
    "data-2:/data",
  ]);
});

test("a volume naming a service the compose lacks is a hard error", () => {
  assert.throws(
    () =>
      buildDoc(
        `
services:
  web:
    image: nginx
`,
        {
          volumes: [
            vol({ name: "data", service: "worker", mountPath: "/data" }),
          ],
        },
      ),
    /worker/,
  );
});

test("no volumes ⇒ no `volumes:` key anywhere (byte-identical baseline)", () => {
  const base = buildComposeStack({
    network: "deplo-team-team_test",
    compose: "services:\n  web:\n    image: nginx\n",
    name: "deplo-demo",
    deployKey: "demo",
    appId: "p1",
    domainRoutes: [route("demo.1.2.3.4.deplo.site", "web", 80)],
  });
  const withEmpty = buildComposeStack({
    network: "deplo-team-team_test",
    compose: "services:\n  web:\n    image: nginx\n",
    name: "deplo-demo",
    deployKey: "demo",
    appId: "p1",
    domainRoutes: [route("demo.1.2.3.4.deplo.site", "web", 80)],
    volumes: [],
  });
  assert.equal(withEmpty, base);
  assert.ok(!base.includes("volumes:"));
});

test("a Volume or a Bind attached in Settings to a service with replicas is refused, as it is in the YAML; a File is not", () => {
  const scaled =
    "services:\n  web:\n    image: nginx\n    deploy:\n      replicas: 3\n";
  const refused =
    /An app that keeps data on its own disk runs one copy\. Keep the data in a database to run more\./;
  assert.throws(
    () =>
      buildDoc(scaled, {
        volumes: [vol({ name: "data", mountPath: "/data" })],
      }),
    refused,
  );
  assert.throws(
    () =>
      buildDoc(scaled, {
        volumes: [
          vol({ type: "host", hostPath: "/srv/media", mountPath: "/media" }),
        ],
      }),
    refused,
  );
  const withFile = buildDoc(scaled, {
    filesDir: "/data/stacks/demo.files",
    volumes: [
      vol({
        type: "app",
        projectPath: "conf/app.toml",
        mountPath: "/app.toml",
      }),
    ],
  });
  assert.equal(volsOf(withFile.services.web).length, 1);
});

test("a Volume takes the place of a compose entry that names nothing there", () => {
  const doc = buildDoc(
    `
services:
  web:
    image: nginx
    volumes:
      - /data
      - keep:/keep
volumes:
  keep: {}
`,
    {
      volumes: [
        vol({
          name: "web-data",
          service: "web",
          mountPath: "/data",
          origin: "compose",
        }),
      ],
    },
  );
  const vols = volsOf(doc.services.web as Svc & { volumes?: unknown });
  assert.deepEqual(vols, ["keep:/keep", "web-data:/data"]);
  assert.equal(
    (topVolumes(doc) as Record<string, { name?: string }>)["web-data"]?.name,
    "deplo-demo-web-data",
  );
});

test("a mode naming both ro and rw renders the one compose applies, the last", () => {
  const doc = buildDoc(
    `
services:
  web:
    image: nginx
    volumes:
      - ./a:/a:ro,rw
      - ./b:/b:rw,z,ro
`,
    { filesDir: "/srv/stacks/files/demo" },
  );
  const vols = volsOf(doc.services.web as Svc & { volumes?: unknown });
  assert.ok(vols.includes("/srv/stacks/files/demo/a:/a:rw"), vols.join("\n"));
  assert.ok(vols.includes("/srv/stacks/files/demo/b:/b:z,ro"), vols.join("\n"));
});

test("an env file inside a folder the stack can write is refused at render", () => {
  assert.throws(
    () =>
      buildDoc(
        "services:\n  web:\n    image: nginx\n    volumes: ['./:/w']\n    env_file: ./app.env\n",
        { filesDir: "/srv/stacks/files/demo" },
      ),
    /could swap that file for a link/,
  );
});

test("a path without `./` is anchored too, so the server agent checks it for planted links", () => {
  const doc = buildDoc(
    `
services:
  web:
    image: nginx
    volumes:
      - {type: bind, source: evil, target: /host}
      - ..evil:/up
      - .env:/app/.env
      - {type: volume, source: data, target: /data}
volumes:
  data: {}
`,
    { filesDir: "/srv/stacks/files/demo" },
  );
  const vols = volsOf(doc.services.web as Svc & { volumes?: unknown });
  assert.deepEqual(vols, [
    { type: "bind", source: "/srv/stacks/files/demo/evil", target: "/host" },
    "/srv/stacks/files/demo/..evil:/up",
    "/srv/stacks/files/demo/.env:/app/.env",
    { type: "volume", source: "data", target: "/data" },
  ]);
});
