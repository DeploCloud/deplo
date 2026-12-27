import { test } from "node:test";
import assert from "node:assert/strict";

import { createTranslator } from "next-intl";

import { LOCALES, RAW, leaves, sampleValues } from "./messages-test-helpers";
import { withBrand } from "./with-brand";

const PLAIN = "Xylo";

// Every message that says the name, as a reader sees it.
function rendered(brand: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const locale of LOCALES) {
    const t = createTranslator({
      locale,
      messages: withBrand(RAW[locale], brand) as never,
      onError: (e) => assert.fail(`${brand}, ${locale}: ${e.message}`),
    });
    for (const [key, message] of leaves(RAW[locale])) {
      if (!message.includes("{brand}")) continue;
      const values = sampleValues(message);
      delete values.brand;
      out.set(
        `${locale} ${key}`,
        (t.markup as (k: string, v?: unknown) => string)(
          key,
          Object.keys(values).length ? values : undefined,
        ),
      );
    }
  }
  return out;
}

test("a name with message syntax in it reads as it was typed, in every message", () => {
  const plain = rendered(PLAIN);
  assert.ok(plain.size > 1_000);
  for (const name of [
    "Acme {dev}",
    "<Acme>",
    "R<D",
    "}{",
    "C# Cloud",
    "Rockin'",
    "it's '{a}' <b>'",
    "$& $$ Acme",
  ]) {
    const wrong = [...rendered(name)].filter(
      ([key, text]) => text !== plain.get(key)!.replaceAll(PLAIN, () => name),
    );
    assert.deepEqual(wrong, [], name);
  }
});
