import { test } from "node:test";
import assert from "node:assert/strict";

import { brandingProblems, isBrandUrl } from "./fields";

const blank = {
  name: "",
  supportUrl: "",
  privacyUrl: "",
  termsUrl: "",
  senderName: "",
  senderAddress: "",
  emailSignature: "",
};

test("empty fields are fine, and a link must be https, http or mailto", () => {
  assert.deepEqual(brandingProblems(blank), {});
  assert.ok(isBrandUrl("mailto:help@acme.com"));
  assert.ok(!isBrandUrl("javascript:alert(1)"));
  assert.ok(!isBrandUrl(`https://acme.com/${"a".repeat(500)}`));
});

test("each field names its own problem", () => {
  assert.deepEqual(
    brandingProblems({
      ...blank,
      name: "x".repeat(41),
      privacyUrl: "acme.com/privacy",
      senderAddress: "billing",
      emailSignature: "y".repeat(1001),
    }),
    {
      name: { key: "nameTooLong", max: 40 },
      privacyUrl: { key: "badUrl", url: "acme.com/privacy" },
      senderAddress: { key: "badAddress", address: "billing" },
      emailSignature: { key: "signatureTooLong", max: 1000 },
    },
  );
});
