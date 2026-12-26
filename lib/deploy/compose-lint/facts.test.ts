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
  const broken = composeFacts("services:\n  web: [\n");
  assert.deepEqual(broken.services, []);
  assert.equal(hasBlockingErrors(broken.diagnostics), true);
});
