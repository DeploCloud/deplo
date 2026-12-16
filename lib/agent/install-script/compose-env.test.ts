import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";

import { bash } from "./install-script-test-helpers";

/** The heredoc install.sh writes the control plane's docker-compose.yml from. */
async function composeTemplate(): Promise<string> {
  const script = await readFile(join(process.cwd(), "install.sh"), "utf8");
  const start = script.indexOf('docker-compose.yml" <<EOF\n');
  assert.ok(start >= 0, "compose heredoc not found in install.sh");
  const body = script.slice(script.indexOf("\n", start) + 1);
  return body.slice(0, body.indexOf("\nEOF\n"));
}

async function renderedEnv(vars: Record<string, string>): Promise<unknown[]> {
  const assign = Object.entries({
    DEPLO_IMAGE: "img",
    DEPLO_EXPOSE: "",
    ...vars,
  })
    .map(([k, v]) => `${k}='${v}'`)
    .join("\n");
  const yml = await bash(
    `${assign}\ncat <<EOF\n${await composeTemplate()}\nEOF`,
  );
  return parse(yml).services.deplo.environment;
}

test("an IPv6 address ending in :: stays a string in the panel's environment", async () => {
  const env = await renderedEnv({
    PUBLIC_URL: "https://deplo.example.com",
    // An IPv6-only server: SERVER_IP is the IPv6 too.
    SERVER_IP: "2001:db8::",
    SERVER_IPV4: "",
    SERVER_IPV6: "2001:db8::",
    HOST_NAME: "host",
    PANEL_PORT: "3000",
    LINK_PORT: "3101",
    TAKEOVER: "",
  });
  for (const entry of env)
    assert.equal(
      typeof entry,
      "string",
      `compose rejects a mapping here: ${JSON.stringify(entry)}`,
    );
  assert.ok(env.includes("DEPLO_SERVER_IPV6=2001:db8::"));
  assert.ok(env.includes("DEPLO_SERVER_IP=2001:db8::"));
});
