import assert from "node:assert/strict";
import { test } from "node:test";
import { hasBlockingErrors, needsHostAccess } from "./diagnostics";
import { composeFacts } from "./facts";

test("the facts are the services, the routes and the findings", () => {
  const facts = composeFacts(
    'services:\n  web:\n    image: nginx\n    ports: ["8080:80"]\n  db:\n    image: postgres:17\n',
  );
  assert.deepEqual(facts.services, ["web", "db"]);
  assert.equal(facts.routes[0]?.name, "web");
  assert.equal(hasBlockingErrors(facts.diagnostics), false);
  assert.equal(needsHostAccess(facts.diagnostics), false);
});

test("a stack that reaches the host says so, and broken YAML blocks", () => {
  const host = composeFacts(
    'services:\n  web:\n    image: nginx\n    volumes: ["/:/host"]\n',
  );
  assert.equal(needsHostAccess(host.diagnostics), true);
  // Everything the save asks the grant for is announced, not only mounts.
  for (const extra of [
    "secrets: {s: {file: /etc/shadow}}",
    "networks: {default: {external: true, name: other}}",
    "  api: {build: {context: /srv/x}}",
  ])
    assert.equal(
      needsHostAccess(
        composeFacts(`services:\n  web: {image: nginx}\n${extra}\n`)
          .diagnostics,
      ),
      true,
      extra,
    );
  const broken = composeFacts("services:\n  web: [\n");
  assert.deepEqual(broken.services, []);
  assert.equal(hasBlockingErrors(broken.diagnostics), true);
});
