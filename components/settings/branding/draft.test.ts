import { test } from "node:test";
import assert from "node:assert/strict";

import {
  brandingChanges,
  previewBrand,
  previewEmail,
  type BrandingDraft,
} from "./draft";

const BLANK: BrandingDraft = {
  name: "",
  logoLight: null,
  logoDark: null,
  icon: null,
  supportUrl: "",
  privacyUrl: "",
  termsUrl: "",
  senderName: "",
  senderAddress: "",
  emailSignature: "",
  poweredBy: true,
  docsLinks: true,
};
const COPY = {
  subject: "Test email from {brand}",
  body: "This is a test from {brand}.",
  poweredBy: "Powered by Deplo",
};

test("an untouched draft previews Deplo itself, with no Powered by", () => {
  const b = previewBrand(BLANK);
  assert.equal(b.name, "Deplo");
  assert.equal(b.showPoweredBy, false);
  assert.equal(b.whiteLabeled, false);
});

test("a name of its own brings Powered by until the switch turns it off", () => {
  const named = { ...BLANK, name: "  Acme Cloud " };
  assert.equal(previewBrand(named).name, "Acme Cloud");
  assert.equal(previewBrand(named).showPoweredBy, true);
  assert.equal(
    previewBrand({ ...named, poweredBy: false }).showPoweredBy,
    false,
  );
  assert.equal(previewBrand({ ...BLANK, icon: "data:x" }).showPoweredBy, true);
});

test("a blank link previews as no link", () => {
  const b = previewBrand({
    ...BLANK,
    supportUrl: "  ",
    termsUrl: "https://a.co",
  });
  assert.equal(b.supportUrl, null);
  assert.equal(b.termsUrl, "https://a.co");
});

test("the email names the draft brand and carries its signature", () => {
  const mail = previewEmail(
    { ...BLANK, name: "Acme", emailSignature: "The Acme team" },
    COPY,
  );
  assert.equal(mail.subject, "Test email from Acme");
  assert.match(mail.html, /This is a test from Acme\./);
  assert.match(mail.html, /The Acme team/);
  assert.match(mail.html, /Powered by Deplo/);
  assert.doesNotMatch(previewEmail(BLANK, COPY).html, /Powered by/);
});

test("only changed fields are sent", () => {
  assert.deepEqual(brandingChanges(BLANK, { ...BLANK, name: "A" }), {
    name: "A",
  });
});
