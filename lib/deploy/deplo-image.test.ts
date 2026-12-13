import { test } from "node:test";
import assert from "node:assert/strict";

import yaml from "../yaml";
import { deploImageClaim, serviceDeploImage } from "./deplo-image";
import { servicesOf } from "./compose-lint/document";
import { buildComposeStack } from "./compose-stack/render";
import { prepareSourceCompose } from "./build/source-compose";
import { lintCompose } from "./compose-lint/lint";

test("deplo/ on Docker Hub is Deplo's own; a variable in the namespace cannot be told apart", () => {
  for (const ref of [
    "deplo/web:dpl_0a1b2c3d",
    "docker.io/deplo/web",
    "index.docker.io/deplo/web:1",
    "Deplo/Web:dpl_1",
    "deplo/${APP}:1",
  ])
    assert.equal(deploImageClaim(ref), "deplo", ref);
  for (const ref of [
    "${IMAGE}",
    "${IMAGE:-nginx}",
    "${REGISTRY}/app:1",
    "docker.io/${NS}/app",
    "docker.io/${NAME}",
  ])
    assert.equal(deploImageClaim(ref), "unknown", ref);
  for (const ref of [
    "nginx:1.27",
    "myapp:${TAG}",
    "acme/deplo:dpl_1",
    "ghcr.io/deplo/web:1",
    "ghcr.io/${ORG}/app",
    "localhost/deplo/web",
    "deplo-web:latest",
    "org/${NAME}:1",
    "docker.io/nginx",
  ])
    assert.equal(deploImageClaim(ref), null, ref);
});

const stack = (compose: string) =>
  buildComposeStack({
    network: "deplo-team-team_test",
    compose,
    name: "deplo-shop",
    deployKey: "shop",
    appId: "p1",
    domainRoutes: [],
  });

test("a stack cannot run an image Deplo built for another app", () => {
  assert.throws(
    () => stack("services:\n  web:\n    image: deplo/other-app:dpl_0a1b2c3d\n"),
    /`deplo\/other-app:dpl_0a1b2c3d`, a name under `deplo\/`/,
  );
  assert.throws(
    () => stack("services:\n  web:\n    image: ${IMAGE}\n"),
    /takes its image name from a variable/,
  );
  // A built service is tagged by Deplo with this stack's own name.
  assert.match(
    stack(
      "services:\n  api:\n    build: .\n    image: deplo/shop-api:abc123\n",
    ),
    /deplo\/shop-api:abc123/,
  );
  assert.throws(
    () => stack("services:\n  api:\n    image: deplo/shop-api:abc123\n"),
    /a name under `deplo\/`/,
    "the stack's own name without a build is somebody's image to run",
  );
});

test("a compose file from the repository may not name an image in deplo/ it does not build", () => {
  assert.throws(
    () =>
      prepareSourceCompose(
        "services:\n  web:\n    image: deplo/other:dpl_1\n",
        {
          deployKey: "shop",
          tag: "abc123",
        },
      ),
    /docker-compose from your repository: service `web` uses `deplo\/other:dpl_1`/,
  );
  const built = prepareSourceCompose(
    "services:\n  web:\n    build: .\n    image: deplo/other:dpl_1\n",
    { deployKey: "shop", tag: "abc123" },
  );
  assert.match(built.yaml, /image: deplo\/shop-web:abc123/);
});

test("the editor marks an image in deplo/ on its line", () => {
  const diag = lintCompose(
    "services:\n  web:\n    image: deplo/other:dpl_1\n",
  ).find((d) => d.rule === "deplo-image");
  assert.equal(diag?.severity, "error");
  assert.equal(diag?.line, 3);
});

const images = (compose: string, deployKey = "shop") => {
  const out = buildComposeStack({
    network: "deplo-team-team_test",
    compose,
    name: `deplo-${deployKey}`,
    deployKey,
    appId: "p1",
    domainRoutes: [],
  });
  const doc = yaml.load(out) as {
    services: Record<string, { image?: string; build?: { tags?: unknown } }>;
  };
  return doc.services;
};

test("a build tags only Deplo's own name, so no database or app on the server runs it", () => {
  const s = images(`services:
  api:
    build:
      context: https://github.com/acme/api.git
      tags: [traefik:v3, "tecnativa/docker-socket-proxy:latest"]
    image: postgres:17-alpine
  db:
    image: postgres:17-alpine
  cache:
    image: redis:7
`);
  assert.equal(s.api.image, "deplo/shop/api:17-alpine");
  assert.equal(s.api.build?.tags, undefined, "build.tags tags nothing");
  assert.equal(
    s.db.image,
    "deplo/shop/api:17-alpine",
    "a stack runs its own build",
  );
  assert.equal(s.cache.image, "redis:7");
});

test("every way a stack builds is renamed, and a name in deplo/ is rewritten, not refused", () => {
  const s = images(`services:
  api:
    build: https://github.com/acme/api.git
    image: deplo/other-app:dpl_0a1b2c3d
  plain:
    build: https://github.com/acme/api.git
  via:
    extends: api
    image: traefik:v3
  spoof:
    build: https://github.com/acme/api.git
    image: deplo/shop-api:abc123
`);
  assert.equal(s.api.image, "deplo/shop/api:dpl_0a1b2c3d");
  assert.equal(s.plain.image, "deplo/shop/plain");
  assert.equal(s.via.image, "deplo/shop/via:v3", "extends builds too");
  assert.equal(
    s.spoof.image,
    "deplo/shop/spoof:abc123",
    "a repository stack's name is its own service's only",
  );
  assert.equal(
    images("services:\n  web:\n    build: https://x.test/a.git\n", "shop__pr-3")
      .web.image,
    "deplo/shop__pr-3/web",
  );
});

test("the save check and the editor leave a build's own name to the rename", () => {
  const compose =
    "services:\n  api:\n    build: .\n    image: deplo/x:1\n  worker:\n    image: deplo/x:1\n";
  assert.equal(serviceDeploImage(servicesOf(compose) ?? {}), null);
  assert.equal(
    lintCompose(compose).find((d) => d.rule === "deplo-image"),
    undefined,
  );
  assert.equal(
    serviceDeploImage(
      servicesOf("services:\n  api:\n    image: deplo/x:1\n") ?? {},
    )?.service,
    "api",
  );
});

test("a repository stack's service that runs its own build follows the build's name", () => {
  const out = prepareSourceCompose(
    "services:\n  web:\n    build: { context: ., tags: [nginx:1] }\n    image: acme/web:1\n  worker:\n    image: acme/web:1\n",
    { deployKey: "shop", tag: "abc123" },
  );
  const doc = yaml.load(out.yaml) as {
    services: Record<string, { image?: string; build?: { tags?: unknown } }>;
  };
  assert.equal(doc.services.web.image, "deplo/shop-web:abc123");
  assert.equal(doc.services.web.build?.tags, undefined);
  assert.equal(doc.services.worker.image, "deplo/shop-web:abc123");
});

test("an image ID, an image volume and a docker-image context reach deplo/ too", () => {
  assert.equal(deploImageClaim("3f2a"), "deplo");
  assert.equal(deploImageClaim("sha256:3f2a9c0d"), "deplo");
  assert.equal(deploImageClaim("cafe:1.2"), null);
  const svc = (extra: Record<string, unknown>) => ({
    a: { image: "alpine", ...extra },
  });
  assert.equal(
    serviceDeploImage(
      svc({
        volumes: [{ type: "image", source: "deplo/shop/web", target: "/x" }],
      }),
    )?.image,
    "deplo/shop/web",
  );
  assert.equal(
    serviceDeploImage(
      svc({
        build: {
          context: ".",
          additional_contexts: { v: "docker-image://deplo/shop/web" },
        },
      }),
    )?.image,
    "deplo/shop/web",
  );
  assert.equal(
    serviceDeploImage(
      svc({
        build: {
          context: ".",
          additional_contexts: ["v=docker-image://deplo/shop/web"],
        },
      }),
    )?.image,
    "deplo/shop/web",
  );
  assert.equal(
    serviceDeploImage(
      svc({ volumes: [{ type: "image", source: "nginx:1.27", target: "/x" }] }),
    ),
    null,
  );
});
