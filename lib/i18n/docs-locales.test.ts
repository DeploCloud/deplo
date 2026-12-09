import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { docsUrl } from "../docs";
import { DOCS_LOCALES } from "./docs-locales";

describe("docsUrl", () => {
  test("English, and a language the manual lacks, open the English page", () => {
    assert.equal(docsUrl("docs.home"), "https://deplo.build/docs");
    assert.equal(
      docsUrl("upgrade.recovery", "it"),
      "https://deplo.build/docs/operations/recovery#an-update-broke-deplo",
    );
  });

  test("a translated manual gets the language after /docs", (t) => {
    (DOCS_LOCALES as string[]).push("it", "pt-BR");
    t.after(() => (DOCS_LOCALES as string[]).splice(0));
    assert.equal(docsUrl("docs.home", "it"), "https://deplo.build/docs/it");
    assert.equal(
      docsUrl("upgrade.recovery", "pt-BR"),
      "https://deplo.build/docs/pt-br/operations/recovery#an-update-broke-deplo",
    );
    assert.equal(docsUrl("docs.home", "en"), "https://deplo.build/docs");
  });
});
