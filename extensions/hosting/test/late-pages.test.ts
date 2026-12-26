import assert from "node:assert/strict";
import { test } from "node:test";
import { insert } from "../src/shared/store";
import { aProduct, hosting } from "./host";
import { held, openPage } from "./page";
import { seed } from "./staff-fixtures";

type Page = Awaited<ReturnType<typeof openPage>>;
const click = (page: Page, label: string) => void page.button(label).onclick!();
const title = ({ body }: Page) => body.all("h2")[0]?.textContent;

for (const { area, read, first, second } of [
  {
    area: "customers",
    read: "customers.read",
    first: "Anna Verdi",
    second: "Mario Rossi",
  },
  {
    area: "services",
    read: "services.read",
    first: "Pack",
    second: "n8n Small",
  },
])
  test(`${area}: of two opened in a row the last one stays, whatever answers last`, async (t) => {
    const host = hosting();
    await seed(host, {
      customers: [{}, { name: "Anna Verdi" }],
      services: [{}, { product_name: "Pack" }],
    });
    const page = await openPage(t, host, area);
    const answers = held(host, read);
    click(page, first);
    const late = await answers.arrived(1);
    click(page, second);
    (await answers.arrived(2))();
    while (!title(page)) await new Promise((done) => setImmediate(done));
    late();
    await page.settle();
    assert.equal(title(page), second);
  });

for (const [area, query] of [
  ["customers", { customer: "cus_1" }],
  ["services", { service: "svc_1" }],
] as const)
  test(`${area}: who went back to the list stays there when the change is done`, async (t) => {
    const host = hosting();
    await seed(host, { services: [{ state: "suspended" }] });
    const page = await openPage(t, host, area, { query });
    const answers = held(host, `${area}.lifecycle`);
    click(page, "Reactivate");
    const done = await answers.arrived(1);
    click(page, "Back");
    done();
    await page.settle();
    assert.equal(title(page), undefined);
    assert.ok(page.body.all("table").length);
  });

test("products: what is being written stays when another one goes on sale", async (t) => {
  const host = hosting();
  await host.inside(() => insert("products", aProduct({ active: false })));
  const page = await openPage(t, host, "products");
  const answers = held(host, "products.activate");
  click(page, "Put on sale");
  const done = await answers.arrived(1);
  click(page, "New product");
  while (!page.body.all('[data-field="name"]').length)
    await new Promise((d) => setImmediate(d));
  page.control("name").value = "Pack";
  done();
  await page.settle();
  assert.equal(page.control("name").value, "Pack");
});

test("integrations: what is being written stays when another one opens late", async (t) => {
  const host = hosting();
  await seed(host, {});
  const page = await openPage(t, host, "integrations");
  const answers = held(host, "integrations.list");
  click(page, "Open");
  const late = await answers.arrived(1);
  click(page, "Connect a billing system");
  click(page, "Next");
  page.control("name").value = "Shop";
  late();
  await page.settle();
  assert.equal(title(page), "Where it is");
  assert.equal(page.control("name").value, "Shop");
});

test("email: a save that ends after a change of language is kept for its own", async (t) => {
  const host = hosting();
  const page = await openPage(t, host, "email");
  await page.press("Write your own");
  await page.set("subject", "Hello");
  const answers = held(host, "email.save");
  click(page, "Save");
  const done = await answers.arrived(1);
  const languages = page.body.all("select")[0];
  languages.value = "it";
  void languages.onchange!();
  click(page, "Change language");
  await new Promise((d) => setImmediate(d));
  done();
  await page.settle();
  // Italian has no text of its own: leaving and coming back must not show the English one.
  languages.value = "de";
  const now = page.body.all("select")[0];
  now.value = "de";
  void now.onchange!();
  await page.settle();
  const back = page.body.all("select")[0];
  back.value = "it";
  void back.onchange!();
  await page.settle();
  assert.match(page.text(), /customers get the standard text/);
});
