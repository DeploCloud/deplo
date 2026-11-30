import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { buildSchema, isObjectType } from "graphql";

const sdl = readFileSync(
  path.join(process.cwd(), "lib/graphql/schema.graphql"),
  "utf8",
);

test("no certificate type has a way to read a key or the PEM back", () => {
  const schema = buildSchema(sdl);
  for (const name of ["Certificate", "HostnameCertificate", "CertificateUse"]) {
    const type = schema.getType(name);
    assert.ok(isObjectType(type), `${name} is gone`);
    const leaking = Object.keys(type.getFields()).filter((f) =>
      /key|pem|secret|enc/i.test(f),
    );
    assert.deepEqual(leaking, [], `${name} exposes ${leaking.join(", ")}`);
  }
});
