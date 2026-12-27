import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bash, shellFn } from "./install-script-test-helpers";

test("a domain pasted from the address bar is read as its host", async () => {
  const fn = await shellFn("install.sh", "domain_host");
  const typed = {
    "panel.acme.com": "panel.acme.com",
    "https://Panel.acme.com/": "panel.acme.com",
    "http://panel.acme.com:8443/login?x=1": "panel.acme.com",
    "panel.acme.com.": "panel.acme.com",
    "2001:db8::1": "2001:db8::1",
    "https://": "",
  };
  const out = await bash(
    `set -eu\n${fn}\n${Object.keys(typed)
      .map((d) => `domain_host '${d}'; echo`)
      .join("\n")}`,
  );
  assert.deepEqual(out.trimEnd().split("\n"), [
    ...Object.values(typed).slice(0, -1),
  ]);
});

test("a server whose only resolver is its own does not end the install", async () => {
  const script = await readFile("install-agent.sh", "utf8");
  const read = /^ {2}up="\$\(awk[\s\S]*?\| tr [^\n]*\n.*8\.8\.8\.8"$/m.exec(
    script,
  )?.[0];
  assert.ok(read, "the resolver line moved");
  const dir = await mkdtemp(join(tmpdir(), "deplo-dns-"));
  try {
    await writeFile(join(dir, "resolv.conf"), "nameserver 127.0.0.1\n");
    const out = await bash(
      `set -Eeuo pipefail\nsrc=${dir}/resolv.conf\n${read}\necho "$up"`,
    );
    assert.equal(out.trim(), "1.1.1.1 8.8.8.8");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
