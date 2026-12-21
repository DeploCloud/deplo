import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { docsUrl } from "../docs";
import { DOCS_LOCALES } from "./docs-locales";
import { DEFAULT_LOCALE, LOCALES } from "./locales";

describe("docsUrl", () => {
  test("English opens the English page", () => {
    assert.equal(docsUrl("docs.home"), "https://deplo.build/docs");
    assert.equal(docsUrl("docs.home", "en"), "https://deplo.build/docs");
  });

  test("every other language opens the manual in that language", () => {
    assert.deepEqual(
      [...DOCS_LOCALES].sort(),
      LOCALES.filter((l) => l !== DEFAULT_LOCALE).sort(),
    );
    assert.equal(docsUrl("docs.home", "it"), "https://deplo.build/docs/it");
    assert.equal(
      docsUrl("upgrade.recovery", "pt-BR"),
      "https://deplo.build/docs/pt-br/operations/recovery#an-update-broke-deplo",
    );
  });

  test("a language the manual lacks opens the English page", (t) => {
    const list = DOCS_LOCALES as string[];
    list.splice(list.indexOf("it"), 1);
    t.after(() => list.push("it"));
    assert.equal(
      docsUrl("upgrade.recovery", "it"),
      "https://deplo.build/docs/operations/recovery#an-update-broke-deplo",
    );
  });
});
