import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync } from "node:crypto";

import { checkPackage } from "@deplocloud/sdk/package";

import { packDepx, signedDepx, zipDepx, UPTIME } from "./depx-test-helpers";
import { PRODUCTION_KEY } from "./production-key";
import {
  __setSigningForTest,
  checkProfilePackage,
  trustedSigner,
} from "./signing-keys";

const pair = () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    privateKey,
    pem: publicKey.export({ type: "spki", format: "pem" }) as string,
  };
};
const production = pair();

afterEach(() => __setSigningForTest());

const signer = (zip: Uint8Array) => {
  const r = checkProfilePackage(zip);
  return "error" in r ? `error: ${r.error}` : "trusted";
};

test("the key Deplo ships is a public Ed25519 key", () => {
  assert.match(PRODUCTION_KEY!, /^-----BEGIN PUBLIC KEY-----/);
  assert.equal(createPublicKey(PRODUCTION_KEY!).asymmetricKeyType, "ed25519");
});

test("only a package signed with DeploCloud's key is trusted, in a test build too", () => {
  for (const devBuild of [true, false]) {
    __setSigningForTest({ productionKey: production.pem, devBuild });
    assert.equal(signer(signedDepx(production.privateKey)), "trusted");
  }
});

test("a package signed by another key is an error", () => {
  __setSigningForTest({ productionKey: production.pem, devBuild: true });
  assert.match(signer(signedDepx(pair().privateKey)), /^error: .*signature/);
});

test("an unsigned profile package is an error", () => {
  __setSigningForTest({ productionKey: production.pem, devBuild: true });
  assert.match(signer(packDepx()), /^error: .*not signed/);
});

test("a file changed after signing is an error", () => {
  __setSigningForTest({ productionKey: production.pem });
  const whole = signedDepx(production.privateKey);
  const first = checkPackage(whole, { deploVersion: null });
  assert.ok(first.ok);
  const swapped = zipDepx({
    "manifest.json": JSON.stringify({ ...UPTIME, version: "9.0.0" }),
    "worker/index.mjs": "export default {};\n",
    "signature.sig": first.contents.get("signature.sig")!,
  });
  assert.match(signer(swapped), /^error: .*signature/);
});

test("an installation signed for development is trusted only in a test build", () => {
  __setSigningForTest({ productionKey: production.pem, devBuild: false });
  assert.equal(trustedSigner("development"), false);
  assert.equal(trustedSigner("production"), true);
  __setSigningForTest({ productionKey: production.pem, devBuild: true });
  assert.equal(trustedSigner("development"), true);
});

test("without any key nothing is trusted", () => {
  __setSigningForTest({ productionKey: null, devBuild: true });
  assert.match(signer(signedDepx(production.privateKey)), /^error: /);
  for (const s of [null, "", "marketplace"])
    assert.equal(trustedSigner(s), false);
});
