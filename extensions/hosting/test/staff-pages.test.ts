import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { LOCALES } from "../src/shared/types";
import { hosting, json, ROOT } from "./host";
import { openPage } from "./page";
import { seed } from "./staff-fixtures";

const dialog = (body: Awaited<ReturnType<typeof openPage>>["body"]) =>
  body.all("dialog")[0];

test("who suspends reads the very words the visitors will", () => {
  for (const lang of LOCALES) {
    const panel = JSON.parse(
      readFileSync(
        join(ROOT, `../../lib/i18n/messages/${lang}/notify.json`),
        "utf8",
      ),
    );
    const text = json(`locales/${lang}.json`)[
      "ui.services.confirm.suspend.text"
    ];
    assert.ok(text.includes(`"${panel.offlinePage.unavailable}"`), lang);
  }
});

test("what stops a service asks first, in red, and names the order", async (t) => {
  const host = hosting();
  await seed(host, { services: [{}] });
  const page = await openPage(t, host, "services", {
    query: { service: "svc_1" },
  });
  for (const op of ["suspend", "close"]) {
    await page.press(json("locales/en.json")[`ui.common.op.${op}`]);
    const asks = dialog(page.body);
    assert.match(asks.textContent, /order 1042 stops now/);
    assert.equal(asks.all("button.danger").length, 1, op);
    await page.press("Cancel");
  }
});

test("linking with no email says what the field wants", async (t) => {
  const host = hosting();
  await seed(host, { customers: [{}] });
  const page = await openPage(t, host, "customers", {
    query: { customer: "cus_1" },
  });
  await page.set("email", "");
  await page.press("Link");
  assert.equal(page.wrong("email"), "Enter an email, like name@example.com.");
});
