import { test } from "node:test";
import assert from "node:assert/strict";

import { bash, shellFn } from "./install-script-test-helpers";

async function holds(ports: string, port: number): Promise<boolean> {
  const out = await bash(`docker() { printf '%s\\n' ${JSON.stringify(ports)}; }
${await shellFn("install.sh", "ours_holds_port")}
ours_holds_port ${port} && echo yes || echo no`);
  return out.trim() === "yes";
}

// Docker prints consecutive published ports as one range, so 3000 and 3001 read "3000-3001->".
test("a port inside a range Deplo's panel publishes is Deplo's", async () => {
  const panel = "deplo-deplo-1 127.0.0.1:3000-3001->3000-3001/tcp";
  assert.equal(await holds(panel, 3000), true);
  assert.equal(await holds(panel, 3001), true);
  assert.equal(await holds(panel, 3002), false);
});

test("single ports still match, and only on Deplo's own containers", async () => {
  assert.equal(
    await holds("deplo-traefik 0.0.0.0:80->80/tcp, 0.0.0.0:443->443/tcp", 443),
    true,
  );
  assert.equal(await holds("deplo-traefik 0.0.0.0:8080->80/tcp", 80), false);
  assert.equal(
    await holds("nginx 0.0.0.0:3000-3001->3000-3001/tcp", 3000),
    false,
  );
});
