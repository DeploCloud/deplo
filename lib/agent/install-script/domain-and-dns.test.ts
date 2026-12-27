import { test } from "node:test";
import assert from "node:assert/strict";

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
