import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { insert, update } from "../src/shared/store";
import { LOCALES, type Result } from "../src/shared/types";
import type { ServerRow } from "../src/staff/servers";
import { anIp, hosting, json, ROOT } from "./host";
import { openPage } from "./page";
import { good, seed } from "./staff-fixtures";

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
    assert.deepEqual(
      asks.all("button.danger").map((b) => b.textContent),
      [op === "close" ? "Close service" : "Suspend"],
    );
    await page.press("Cancel");
  }
});

test("a move says which address is lost, when staff gave it by hand", async (t) => {
  const host = hosting();
  await seed(host, { services: [{}] });
  await host.inside(async () => {
    await insert("service_ips", anIp());
    await insert(
      "service_ips",
      anIp({
        address: "203.0.113.11",
        kind: "dedicated",
        main: false,
        given_by: "Anna",
      }),
    );
  });
  const page = await openPage(t, host, "services", {
    query: { service: "svc_1" },
  });
  await page.press("Move");
  assert.match(
    dialog(page.body).textContent,
    /lost with the move: 203.0.113.11\./,
  );
});

test("staff close an order that failed: it asks first, and says what happens", async (t) => {
  const host = hosting();
  await seed(host, {
    services: [{ state: "failed", team_id: null, app_id: null }],
  });
  const page = await openPage(t, host, "services", {
    query: { service: "svc_1" },
  });
  await page.press("Close");
  const asks = dialog(page.body);
  assert.match(
    asks.textContent,
    /order 1042 did not work.*billing system is told/,
  );
  assert.doesNotMatch(asks.textContent, /cancel the closure|backups/);
  await page.press("Close service");
  assert.equal(page.body.all(".badge")[0].textContent, "Deleted");
  assert.ok(!page.buttons().includes("Close"));
  assert.ok(!page.buttons().includes("Try again"));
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

test("a link the billing system sends is created, not sent again", async (t) => {
  const host = hosting();
  const { userId } = host.deplo.addUser({ email: "mario@example.com" });
  await seed(host, { customers: [{ user_id: userId }] });
  const open = async () =>
    (
      await openPage(t, host, "customers", { query: { customer: "cus_1" } })
    ).buttons();
  assert.ok((await open()).includes("Send the activation link again"));
  await host.inside(() =>
    update("integrations", { id: "int_1" }, { activation_by: "billing" }),
  );
  assert.ok((await open()).includes("Create a new activation link"));
});

test("our pages name the billing system, the activation link and the App one way", () => {
  const en: Record<string, string> = json("locales/en.json");
  for (const [key, text] of Object.entries(en)) {
    if (
      !/^(description|ui\.(common|error|customers|services|servers)\.)/.test(
        key,
      )
    )
      continue;
    assert.ok(!/billing(?! system)|integration/i.test(text), `${key}: ${text}`);
    // vCPUs per core is the one place where the real cores count.
    if (key !== "ui.servers.per_core")
      assert.ok(!/\b(apps?|applications?|cores?|processor)\b/.test(text), key);
    assert.ok(!/\b(first|their|this|the) link\b/i.test(text), key);
  }
});

test("a service that moves is not said to be active, and dates have one style", async (t) => {
  const host = hosting();
  await seed(host, {
    services: [
      { job: "move" },
      { state: "closing", delete_after: "2027-01-01T10:00:00.000Z" },
    ],
  });
  const open = (service: string) =>
    openPage(t, host, "services", { query: { service } });
  const moving = (await open("svc_1")).body.all(".badge");
  assert.equal(moving[0].textContent, "Moving");
  assert.match((await open("svc_2")).text(), /for good on Jan 1, 2027\./);
});

test("the reason of a failure is told once, and in detail only when it is vague", async (t) => {
  const host = hosting();
  const failed = (error_code: string, error_message: string) => ({
    state: "failed" as const,
    error_code,
    error_message,
    error_owner: "provider" as const,
  });
  await seed(host, {
    services: [
      failed("email_in_use", "A user with this email exists."),
      failed("unavailable", "The App did not start in time."),
    ],
  });
  const open = async (service: string) =>
    (await openPage(t, host, "services", { query: { service } })).text();
  assert.doesNotMatch(await open("svc_1"), /A user with this email exists/);
  assert.match(await open("svc_2"), /The App did not start in time/);
});

test("only who may accept a server sees the button, and it is not red", async (t) => {
  const host = hosting();
  host.deplo.servers[0].sharedUserIds = true;
  const page = await openPage(t, host, "servers");
  await page.press("Accept this server");
  assert.match(page.text(), /Accept [^?]+ for customers\?/);
  assert.equal(dialog(page.body).all("button.danger").length, 0);
  const rows = await host.call<Result<ServerRow[]>>(
    "servers.list",
    {},
    { permissions: ["ext.hosting.view_servers"] },
  );
  assert.ok(good(rows).every((r) => !r.mayAccept));
});

test("with no grace period, closing says that nothing brings it back", async (t) => {
  const host = hosting();
  host.deplo.settings.graceDays = 0;
  await seed(host, { services: [{}] });
  for (const [area, query] of [
    ["services", { service: "svc_1" }],
    ["customers", { customer: "cus_1" }],
  ] as const) {
    const page = await openPage(t, host, area, { query });
    await page.press("Close");
    const asks = dialog(page.body).textContent;
    assert.match(asks, /cannot be cancelled/);
    assert.doesNotMatch(asks, /you can cancel/);
  }
});

test("the page says the address the link went to, not the one the order had", async (t) => {
  const host = hosting();
  const { userId } = host.deplo.addUser({ email: "anna@example.com" });
  await seed(host, { customers: [{ user_id: userId }] });
  const page = await openPage(t, host, "customers", {
    query: { customer: "cus_1" },
  });
  await page.press("Send the activation link again");
  assert.match(page.text(), /link sent to anna@example\.com/);
});

test("the activation link stays on the page when the card cannot be read again", async (t) => {
  const host = hosting();
  const { userId } = host.deplo.addUser({ email: "mario@example.com" });
  await seed(host, { customers: [{ user_id: userId }] });
  await host.inside(() =>
    update("integrations", { id: "int_1" }, { activation_by: "billing" }),
  );
  const page = await openPage(t, host, "customers", {
    query: { customer: "cus_1" },
  });
  const real = host.call.bind(host);
  host.call = (async (name: string, ...rest: [unknown]) => {
    if (name === "customers.read") throw new Error("The network is down.");
    return real(name, ...rest);
  }) as typeof host.call;
  await page.press("Create a new activation link");
  const link = page.body
    .all("input")
    .find((i) => /^https?:/.test(i.value))?.value;
  assert.ok(link, page.text());
});
