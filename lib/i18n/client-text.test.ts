import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { clientText, pageLocale } from "./client-text";

describe("clientText", () => {
  test("English without a page, with its placeholders filled", () => {
    assert.equal(pageLocale(), "en");
    assert.equal(
      clientText("requestFailed", { status: 502 }),
      "Request failed (502)",
    );
  });

  test("follows the page's language", (t) => {
    const doc = { documentElement: { lang: "it" } };
    Object.assign(globalThis, { document: doc });
    t.after(() => {
      delete (globalThis as { document?: unknown }).document;
    });
    assert.equal(clientText("uploadFailed"), "Caricamento non riuscito");
    doc.documentElement.lang = "xx";
    assert.equal(clientText("uploadFailed"), "Upload failed");
  });
});
