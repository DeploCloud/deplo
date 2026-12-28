import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { DeploError } from "@deplocloud/sdk/test";
import { defaultTexts, sendActivation } from "../src/activation";
import { insert, one, writeKv } from "../src/shared/store";
import {
  type CustomerRow,
  type IntegrationRow,
  LOCALES,
  type ServiceRow,
} from "../src/shared/types";
import { problems } from "./contract";
import { aCustomer, aService, type HostingHost, hosting, utc } from "./host";

const DAY_MS = 24 * 3600_000;
const billingSends = { activation_by: "billing" } as IntegrationRow;
const deploSends = { activation_by: "deplo" } as IntegrationRow;

async function world(
  customer: Partial<CustomerRow> = {},
  user: Parameters<HostingHost["deplo"]["addUser"]>[0] = {
    email: "mario@example.com",
    locale: "it",
  },
  answers = {},
) {
  const host = hosting(answers);
  const { userId } = host.deplo.addUser(user);
  await host.inside(async () => {
    await insert("customers", aCustomer({ user_id: userId, ...customer }));
    await insert("services", aService());
  });
  const row = () =>
    host.inside(async () => (await one("customers", { id: "cus_1" }))!);
  const send = async (by: IntegrationRow) => {
    const c = await row();
    return host.inside(() => sendActivation(c, by));
  };
  return { host, userId, row, send, user: host.deplo.users.get(userId)! };
}
const texts = (host: HostingHost, it: { subject: string; text: string }) =>
  host.inside(() => writeKv("email.texts", { it }));

test("activation by Deplo with the standard text, the one the Email page shows", async () => {
  const { host, send, row } = await world();
  const r = await send(deploSends);
  assert.ok(r.ok);
  assert.deepEqual(problems("ActivationLink", r.value), []);
  assert.deepEqual([r.value.sent_by, r.value.url], ["deplo", null]);
  assert.deepEqual(host.deplo.activationEmails, []);
  const [email] = host.deplo.emails;
  assert.equal(email.to, "mario@example.com");
  assert.equal(email.subject, defaultTexts().it.subject);
  assert.match(email.text, /Il tuo servizio .+ è pronto/);
  assert.match(email.text, /https:\/\/panel\.example\.com\/activate\//);
  assert.equal(utc((await row()).activation_expires_at), r.value.expires_at);
  assert.ok(Date.parse(r.value.expires_at) > Date.now() + 6.9 * DAY_MS);
});

test("activation by Deplo with our text, in the person's language", async () => {
  const { host, send, row } = await world({
    name: "Mario $& {link}\r\nRossi",
  });
  await texts(host, {
    subject: "{name}, {service} è pronto",
    text: "Ciao {name}: {service}\n{link}\n{link}",
  });
  const r = await send(deploSends);
  assert.ok(r.ok);
  assert.equal(r.value.url, null);
  assert.deepEqual(host.deplo.activationEmails, []);
  const [email] = host.deplo.emails;
  assert.equal(email.to, "mario@example.com");
  assert.equal(email.subject, "Mario $& {link} Rossi, n8n Small è pronto");
  const [, first, second] = /\n(https:\S+)\n(https:\S+)$/.exec(email.text)!;
  assert.equal(first, second);
  assert.match(first, /^https:\/\/panel\.example\.com\/activate\//);
  assert.ok(
    email.text.startsWith("Ciao Mario $& {link}\r\nRossi: n8n Small\n"),
  );
  const rest = JSON.stringify([r, await row()]);
  assert.ok(!rest.includes(first), "the link is written nowhere");
});

test("a language without a text of its own, or one that lost its link, uses the standard one", async () => {
  const other = await world({}, { email: "a@example.com", locale: "de" });
  await texts(other.host, { subject: "s", text: "{link}" });
  assert.ok((await other.send(deploSends)).ok);
  assert.equal(other.host.deplo.emails[0].subject, defaultTexts().de.subject);
  for (const text of ["", "Ciao {name}"]) {
    const { host, send } = await world();
    await texts(host, { subject: "s", text });
    assert.ok((await send(deploSends)).ok);
    assert.equal(host.deplo.emails.length, 1);
    assert.match(host.deplo.emails[0].text, /\/activate\//);
  }
});

test("a text with no subject takes the default one, and a long subject is cut", async () => {
  const { host, send } = await world({ name: "x".repeat(200) });
  await texts(host, { subject: " ", text: "{link}" });
  assert.ok((await send(deploSends)).ok);
  assert.equal(host.deplo.emails[0].subject, defaultTexts().it.subject);
  await texts(host, { subject: "{name} {name}", text: "{link}" });
  assert.ok((await send(deploSends)).ok);
  assert.equal(host.deplo.emails[1].subject.length, 200);
});

test("an account linked by staff gets the email at its own address", async () => {
  const { host, send } = await world(
    { email: "billing@example.com", locale: null },
    { email: "real@example.com", locale: null },
  );
  await host.inside(() =>
    writeKv("email.texts", { en: { subject: "s", text: "{link}" } }),
  );
  assert.ok((await send(deploSends)).ok);
  assert.equal(host.deplo.emails[0].to, "real@example.com");
});

test("the email names the service that is ready, not one that ended", async () => {
  const { host, send } = await world();
  await texts(host, { subject: "{service}", text: "{link}" });
  const add = (order_id: string, change: Partial<ServiceRow>) =>
    host.inside(() =>
      insert(
        "services",
        aService({ order_id, id: `svc_${order_id}`, ...change }),
      ),
    );
  await add("2", {
    product_name: "Newest",
    state: "provisioning",
    created_at: "2026-12-26T10:00:00.000Z",
  });
  await add("3", {
    product_name: "Failed",
    state: "failed",
    created_at: "2026-12-27T10:00:00.000Z",
  });
  await add("4", {
    product_name: "Another customer",
    customer_id: "cus_2",
    created_at: "2026-12-28T10:00:00.000Z",
  });
  assert.ok((await send(deploSends)).ok);
  assert.equal(host.deplo.emails[0].subject, "Newest");
});

test("activation by the billing: the link goes back to the caller, and Deplo writes nobody", async () => {
  const { host, send, row } = await world();
  await texts(host, { subject: "s", text: "{link}" });
  const r = await send(billingSends);
  assert.ok(r.ok);
  assert.deepEqual(problems("ActivationLink", r.value), []);
  assert.equal(r.value.sent_by, "billing");
  assert.match(r.value.url!, /\/activate\//);
  assert.equal(
    host.deplo.emails.length + host.deplo.activationEmails.length,
    0,
  );
  const saved = JSON.stringify([await row(), [...host.storage]]);
  assert.ok(!saved.includes(r.value.url!));
});

test("staff and activated customers get no link", async () => {
  for (const by of [deploSends, billingSends]) {
    const staff = await world({}, { email: "s@example.com", staff: true });
    const no = await staff.send(by);
    assert.equal(no.ok || no.error.code, "staff_account");
    const made = staff.host.calls.map((c) => c.action);
    assert.ok(!made.includes("users.activation_link"));

    const active = await world({}, { email: "a@example.com", activated: true });
    const r = await active.send(by);
    assert.equal(r.ok || r.error.code, "customer_activated");
    assert.equal((await active.row()).activated, true, "the card knows it");
    assert.equal(active.host.deplo.emails.length, 0);
    assert.equal(active.host.deplo.activationEmails.length, 0);
  }
});

test("activated or made staff between the check and the link", async () => {
  for (const [meanwhile, want] of [
    [{ activated: true }, "customer_activated"],
    [{ staff: true }, "staff_account"],
    [null, "customer_not_found"],
    ["RATE_LIMITED", "unavailable"],
  ] as const)
    for (const by of [deploSends, billingSends]) {
      const { host, send, user, row } = await world();
      const make = host.answers["users.activation_link"] as (
        i: object,
      ) => unknown;
      host.answers["users.activation_link"] = (input: object) => {
        if (typeof meanwhile === "string") throw new DeploError(meanwhile, "");
        if (meanwhile) Object.assign(user, meanwhile);
        else host.deplo.users.delete(user.userId);
        return make(input);
      };
      const r = await send(by);
      assert.equal(r.ok || r.error.code, want);
      assert.equal((await row()).activated, want === "customer_activated");
    }
});

test("a customer with no account, or whose account is gone, is a refusal", async () => {
  for (const user_id of [null, "usr_gone"]) {
    const { send } = await world({ user_id });
    const r = await send(deploSends);
    assert.equal(r.ok || r.error.code, "customer_not_found");
  }
});

test("an email that does not leave is a refusal, and the card shows no working link", async () => {
  const fails = () => {
    throw new DeploError("UNAVAILABLE", "smtp: token one-time-token");
  };
  const lines: string[] = [];
  const log = mock.method(console, "error", (...a: unknown[]) => {
    lines.push(a.join(" "));
  });
  try {
    for (const own of [true, false]) {
      const { host, send, row } = await world(
        { activation_expires_at: "2027-01-01T00:00:00.000Z" },
        undefined,
        { "email.send": fails },
      );
      if (own) await texts(host, { subject: "s", text: "{link}" });
      const r = await send(deploSends);
      assert.ok(!r.ok);
      assert.equal(r.error.code, "email_not_sent");
      assert.equal(r.error.owner, "provider");
      assert.ok(!JSON.stringify([r, lines]).includes("one-time-token"));
      assert.equal((await row()).activation_expires_at, null);
    }
  } finally {
    log.mock.restore();
  }
});

test("Deplo that does not answer is a refusal to repeat, never an error", async () => {
  for (const action of ["users.read", "users.activation_link"]) {
    const { host, send } = await world();
    host.loseAnswer(action);
    const r = await send(billingSends);
    assert.ok(!r.ok);
    assert.equal(r.error.code, "unavailable");
    assert.ok(r.error.retryAfter);
  }
});

test("a date that cannot be saved does not lose the link", async () => {
  const { host, send } = await world();
  const log = mock.method(console, "error", () => {});
  host.loseAnswer("storage.update");
  try {
    const r = await send(billingSends);
    assert.ok(r.ok && r.value.url);
  } finally {
    log.mock.restore();
  }
});

test("the default texts: six languages, each with its link, none with the product's name", () => {
  const all = defaultTexts();
  assert.deepEqual(Object.keys(all), [...LOCALES]);
  assert.equal(new Set(LOCALES.map((l) => all[l].text)).size, 6);
  for (const l of LOCALES) {
    const { subject, text } = all[l];
    assert.ok(subject && subject.length <= 200 && !/[\r\n]/.test(subject), l);
    for (const p of ["{link}", "{name}", "{service}"])
      assert.ok(text.includes(p), `${l}: ${p}`);
    const used = `${subject} ${text}`.match(/\{\w*\}/g)!;
    assert.deepEqual([...new Set(used)].sort(), [
      "{link}",
      "{name}",
      "{service}",
    ]);
    assert.doesNotMatch(subject + text, /Deplo|[\u2013\u2014]/);
  }
});
