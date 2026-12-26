import { after, afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildHostingPackage } from "../../scripts/build-hosting-package.mjs";
import { __setSigningForTest, checkProfilePackage } from "./signing-keys";

const pem = { type: "spki", format: "pem" } as const;
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const production = privateKey.export({ type: "pkcs8", format: "pem" });

const warn = console.warn;
let warned: string[];
let dir: string;
let out: string;
let keyFile: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "deplo-package-"));
  out = join(dir, "extensions");
  keyFile = join(dir, "key");
  warned = [];
  console.warn = (m: string) => void warned.push(m);
});

afterEach(() => {
  console.warn = warn;
  rmSync(dir, { recursive: true, force: true });
});

after(() => __setSigningForTest());

const read = (name: string) => readFileSync(join(out, name));

test("the build script signs with the key it is given, in a development build too", () => {
  writeFileSync(keyFile, production);
  const productionKey = publicKey.export(pem) as string;
  buildHostingPackage({ out, keyFile, devBuild: true, productionKey });
  assert.deepEqual(readdirSync(out), ["hosting.depx"]);

  __setSigningForTest({ productionKey });
  const checked = checkProfilePackage(read("hosting.depx"), null);
  assert.ok("checked" in checked, "error" in checked ? checked.error : "");
  assert.equal(checked.signedBy, "production");
  assert.equal(checked.checked.manifest.slug, "hosting");
  assert.equal(checked.checked.manifest.profile, "hosting");
});

test("a development build makes its own key and leaves no private one in its output", () => {
  buildHostingPackage({ out, keyFile, devBuild: true });
  assert.deepEqual(readdirSync(out).sort(), [
    "hosting.depx",
    "hosting.dev.pem",
  ]);

  const devKey = read("hosting.dev.pem").toString();
  assert.match(devKey, /^-----BEGIN PUBLIC KEY-----/);
  __setSigningForTest({ devBuild: true });
  const checked = checkProfilePackage(read("hosting.depx"), devKey);
  assert.ok("checked" in checked, "error" in checked ? checked.error : "");
  assert.equal(checked.signedBy, "development");
  for (const [name, body] of [
    ...checked.checked.contents,
    ["hosting.dev.pem", read("hosting.dev.pem")] as const,
  ])
    assert.ok(!Buffer.from(body).includes("PRIVATE KEY"), name);

  __setSigningForTest({ devBuild: false });
  assert.ok("error" in checkProfilePackage(read("hosting.depx"), devKey));
});

test("without a key it writes no package and warns, and fails when one is required", () => {
  // What the release workflow mounts while the repository has no key.
  writeFileSync(keyFile, "\n");
  buildHostingPackage({ out, keyFile });
  assert.deepEqual(readdirSync(out), []);
  assert.match(warned.join("\n"), /without the hosting extension/);

  assert.throws(
    () => buildHostingPackage({ out, keyFile, required: true }),
    /REQUIRE_HOSTING_PACKAGE/,
  );
});

test("a key that is not the one Deplo trusts stops the build", () => {
  writeFileSync(keyFile, production);
  const other = generateKeyPairSync("ed25519").publicKey.export(pem) as string;
  for (const productionKey of [other, null])
    assert.throws(
      () =>
        buildHostingPackage({ out, keyFile, required: true, productionKey }),
      /PRODUCTION_KEY/,
    );
  assert.deepEqual(readdirSync(out), []);
});

test("a key it cannot use stops the build and is not repeated", () => {
  writeFileSync(keyFile, "not-a-key-but-still-secret");
  assert.throws(
    () => buildHostingPackage({ out, keyFile, devBuild: true }),
    (e: Error) => !`${e.stack}`.includes("still-secret"),
  );
  assert.deepEqual(readdirSync(out), []);
});
