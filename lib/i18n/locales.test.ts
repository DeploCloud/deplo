import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { negotiateLocale, pickLocale } from "./locales";

describe("which language", () => {
  test("the browser's first published language wins, a region falls back to its language", () => {
    const all = ["en", "it", "pt-BR"] as const;
    assert.equal(negotiateLocale("it-IT,it;q=0.9,en;q=0.8", all), "it");
    assert.equal(negotiateLocale("pt-PT,pt;q=0.9", all), "pt-BR");
    assert.equal(negotiateLocale("ja,en;q=0.5", all), "en");
    assert.equal(negotiateLocale("en;q=0.1,it;q=0.9", all), "it");
    assert.equal(negotiateLocale("ja", all), null);
    assert.equal(negotiateLocale(null, all), null);
  });

  test("a choice beats the cookie, the browser and the instance; an unknown language counts as no choice", () => {
    assert.equal(pickLocale({ user: "en", acceptLanguage: "fr" }), "en");
    assert.equal(pickLocale({ user: "xx", instanceDefault: "en" }), "en");
    assert.equal(pickLocale({}), "en");
  });
});
