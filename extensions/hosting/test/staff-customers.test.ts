import assert from "node:assert/strict";
import { test } from "node:test";
import { filesOf } from "../src/pages/customers";
import { one } from "../src/shared/store";
import type { ActivationSent, Page, Result } from "../src/shared/types";
import type {
  CustomerCard,
  CustomerListed,
  ExportPart,
} from "../src/staff/customers";
import { type HostingHost, hosting, utc } from "./host";
import { actions, codeOf, good, seed } from "./staff-fixtures";

const customer = (host: HostingHost, id = "cus_1") =>
  host.inside(() => one("customers", { id }));
const list = async (host: HostingHost, input: object) =>
  good(
    await host.call<Result<Page<CustomerListed>>>("customers.list", {
      page: 0,
      ...input,
    }),
  );

test("search finds by name, email and number, and % is a letter like another", async () => {
  const host = hosting();
  await seed(host, {
    customers: [
      { name: "Mario Rossi", email: "mario@example.com", billing_id: "55" },
      { name: "Anna 55%", email: "anna@example.com", billing_id: "56" },
      { name: "Bianchi", email: "b_55@example.com", billing_id: "57" },
      { name: "Verdi", email: "verdi@example.com", billing_id: "A\\9" },
    ],
  });
  const find = async (search: string) =>
    (await list(host, { search })).rows.map((r) => r.id);
  assert.deepEqual(await find("ROSSI"), ["cus_1"]);
  assert.deepEqual(await find("anna@"), ["cus_2"]);
  assert.deepEqual(await find("55"), ["cus_3", "cus_2", "cus_1"], "once each");
  assert.deepEqual(await find("%"), ["cus_2"]);
  assert.deepEqual(await find("b_5"), ["cus_3"]);
  assert.deepEqual(await find("\\"), ["cus_4"]);
  assert.deepEqual(await find("nobody"), []);
  assert.equal((await find("  ")).length, 4, "blank is no search");
  const { rows } = await list(host, {});
  assert.equal(rows[0].billing, "WHMCS");
  assert.ok(!JSON.stringify(rows).includes("SECRET"));
});

test("a search that three columns answer pages without a gap or a double", async () => {
  const host = hosting();
  await seed(host, {
    customers: Array.from({ length: 120 }, (_, i) => ({
      name: i % 3 ? `x${i}` : `acme ${i}`,
      email: i % 3 === 1 ? `acme${i}@example.com` : `u${i}@example.com`,
      billing_id: i % 3 === 2 ? `acme-${i}` : `${i}`,
    })),
  });
  const seen: string[] = [];
  for (let page = 0; ; page++) {
    const p = await list(host, { search: "acme", page });
    seen.push(...p.rows.map((r) => r.id));
    if (!p.more) break;
  }
  assert.equal(seen.length, 120);
  assert.equal(new Set(seen).size, 120);
  assert.equal(seen[0], "cus_120");
});

test("the list learns who chose a password since", async () => {
  const host = hosting();
  const users = [true, false].map((activated, i) =>
    host.deplo.addUser({ email: `u${i}@example.com`, activated }),
  );
  await seed(host, {
    customers: users.map(({ userId }) => ({ user_id: userId })),
  });
  const { rows } = await list(host, {});
  assert.deepEqual(
    rows.map((r) => [r.id, r.activated]),
    [
      ["cus_2", false],
      ["cus_1", true],
    ],
  );
  host.answers["users.read"] = () => {
    throw new Error("no answer");
  };
  assert.equal((await list(host, {})).rows.length, 2, "the list still opens");
});

test("the card says who they are, what they have, and learns that they activated", async () => {
  const host = hosting();
  const user = host.deplo.addUser({
    email: "mario@example.com",
    activated: true,
  });
  await seed(host, { customers: [{ user_id: user.userId }], services: [{}] });
  const card = good(
    await host.call<Result<CustomerCard>>("customers.read", { id: "cus_1" }),
  );
  assert.equal(card.user?.userId, user.userId);
  assert.equal(card.services.length, 1);
  assert.deepEqual(card.billing, { name: "WHMCS", sends_link: false });
  assert.equal(card.graceDays, 7);
  assert.deepEqual(card.may, { manage: true, services: true });
  assert.ok(!JSON.stringify(card).includes("SECRET"));
  assert.equal(card.customer.activated, true);
  assert.equal((await customer(host))?.activated, true);
  assert.equal(
    codeOf(await host.call("customers.read", { id: "nope" })),
    "customer_not_found",
  );
});

test("a user Deplo no longer has is none, and another one can be linked", async () => {
  const host = hosting();
  await seed(host, { customers: [{ user_id: "usr_gone" }] });
  const { user } = good(
    await host.call<Result<CustomerCard>>("customers.read", { id: "cus_1" }),
  );
  assert.equal(user, null);
  const next = host.deplo.addUser({
    email: "new@example.com",
    activated: true,
  });
  assert.equal(
    codeOf(
      await host.call("customers.link_user", {
        id: "cus_1",
        email: " NEW@example.com ",
      }),
    ),
    "ok",
  );
  const row = await customer(host);
  assert.deepEqual([row?.user_id, row?.activated], [next.userId, true]);
});

test("linking refuses a staff account and a user linked in the same billing", async () => {
  const host = hosting();
  const taken = host.deplo.addUser({ email: "taken@example.com" });
  host.deplo.addUser({ email: "staff@example.com", staff: true });
  const elsewhere = host.deplo.addUser({ email: "other@example.com" });
  await seed(host, {
    customers: [
      {},
      { user_id: taken.userId },
      { user_id: elsewhere.userId, integration_id: "int_2" },
    ],
  });
  const link = async (email: unknown, id = "cus_1") => {
    const r = await host.call<Result<null>>("customers.link_user", {
      id,
      email,
    });
    return r.ok ? "ok" : [r.error.code, r.error.field];
  };
  assert.deepEqual(await link("staff@example.com"), ["staff_account", "email"]);
  assert.deepEqual(await link("taken@example.com"), [
    "user_already_linked",
    "email",
  ]);
  assert.deepEqual(await link("nobody@example.com"), [
    "user_not_found",
    "email",
  ]);
  for (const bad of ["", "not an email", undefined])
    assert.deepEqual(await link(bad), ["invalid_value", "email"]);
  assert.equal((await customer(host))?.user_id, null);
  assert.deepEqual(await actions(host), []);

  assert.equal(await link("other@example.com"), "ok", "another billing's");
  assert.equal(await link("other@example.com"), "ok", "twice is once");
  assert.equal((await actions(host)).length, 1);
  const free = host.deplo.addUser({ email: "free@example.com" });
  assert.deepEqual(
    await link(free.email),
    ["not_in_this_state", undefined],
    "a customer with an account keeps it: their services are in its teams",
  );
  assert.equal((await customer(host))?.user_id, elsewhere.userId);
});

test("who was refused for their email is listed with no account, and goes on once linked", async () => {
  const host = hosting();
  const known = host.deplo.addUser({
    email: "mario@example.com",
    activated: true,
  });
  await seed(host, { customers: [{ team_id: null, team_name: null }] });
  const [row] = (await list(host, {})).rows;
  assert.deepEqual(
    [row.id, row.user_id, row.user_intent_at],
    ["cus_1", null, null],
  );
  const { user, services } = good(
    await host.call<Result<CustomerCard>>("customers.read", { id: "cus_1" }),
  );
  assert.deepEqual([user, services], [null, []]);
  good(
    await host.call<Result<null>>("customers.link_user", {
      id: "cus_1",
      email: row.email,
    }),
  );
  assert.equal((await customer(host))?.user_id, known.userId);
});

test("the link goes to who has not activated yet, and never to nobody", async () => {
  const host = hosting();
  const waiting = host.deplo.addUser({ email: "mario@example.com" });
  const done = host.deplo.addUser({ email: "b@example.com", activated: true });
  const staff = host.deplo.addUser({ email: "c@example.com", staff: true });
  await seed(host, {
    customers: [
      { user_id: waiting.userId },
      { user_id: done.userId },
      { user_id: staff.userId },
      {},
    ],
  });
  const send = async (id: string) =>
    codeOf(await host.call("customers.send_link", { id }));
  assert.equal(await send("cus_1"), "ok");
  assert.equal(await send("cus_2"), "customer_activated");
  assert.equal(await send("cus_3"), "staff_account");
  assert.equal(await send("cus_4"), "user_not_found");
  assert.equal(await send("nope"), "customer_not_found");
  const sent = good(
    await host.call<Result<ActivationSent>>("customers.send_link", {
      id: "cus_1",
    }),
  );
  assert.equal(
    utc((await customer(host))?.activation_expires_at),
    sent.expires_at,
    "the card can say until when it works",
  );
  assert.equal((await actions(host)).length, 2);
});

test("every write leaves one staff action, and it holds no link and no email text", async () => {
  const host = hosting();
  const user = host.deplo.addUser({ email: "mario@example.com" });
  host.deplo.addUser({ email: "new@example.com", name: "Mario" });
  await seed(host, {
    customers: [{ user_id: user.userId }, {}],
    services: [{ pay_url: "https://pay.example.com/SECRET" }],
  });
  const who = { userId: "usr_9", name: "Anna" };
  const did = async (fn: string, input: object) => {
    good(await host.call<Result<unknown>>(fn, input, who));
  };
  await did("customers.send_link", { id: "cus_1" });
  await did("customers.link_user", { id: "cus_2", email: "new@example.com" });
  await did("customers.lifecycle", { serviceId: "svc_1", op: "suspend" });
  await did("customers.export", { id: "cus_1" });
  await did("customers.list", { page: 0 });
  await did("customers.read", { id: "cus_1" });
  const rows = await actions(host);
  assert.deepEqual(rows.map((r) => [r.action, r.target]).sort(), [
    ["customers.export", "Mario Rossi (55)"],
    ["customers.lifecycle", "n8n Small (1042)"],
    ["customers.link_user", "Mario Rossi (56)"],
    ["customers.send_link", "Mario Rossi (55)"],
  ]);
  assert.ok(
    !/usr_(?!9)|cus_|svc_/.test(JSON.stringify(rows)),
    "names, not ids",
  );
  for (const r of rows) assert.equal(r.user_name, "Anna");
  assert.ok(!/https?:|SECRET|@|\{link\}/.test(JSON.stringify(rows)));
});

const page = (n: number, cursor: string | null) => ({
  account: {
    userId: "usr_1",
    name: "Mario Rossi",
    username: "mario",
    email: "mario@example.com",
    locale: "it",
    createdAt: "2026-12-25T10:00:00.000Z",
  },
  teams: [{ teamId: "team_1", name: "Mario Rossi apps", role: "owner" }],
  activity: [{ id: `act_${n}`, message: `did ${n}` }],
  addresses: [],
  cursor,
});

test("the export pages to the end and holds no secret", async () => {
  const pages: Record<string, unknown> = {
    first: page(1, "2"),
    2: page(2, "3"),
    3: page(3, null),
  };
  const host = hosting({
    "users.export": ({ cursor }: { cursor?: string }) =>
      pages[cursor ?? "first"],
  });
  const user = host.deplo.addUser({ email: "mario@example.com" });
  await seed(host, {
    customers: [{ user_id: user.userId }],
    services: [
      {
        pay_url: "https://pay.example.com/SECRET",
        upgrade_url: "https://up.example.com/SECRET",
        request_hash: "SECRET-hash",
        lease_token: "SECRET-lease",
        job_json: '{"x":"SECRET"}',
        inputs_json: '{"x":"SECRET"}',
        domain: "acme.example.com",
        addons_json: '{"disk_gb":5}',
      },
    ],
  });
  const parts: ExportPart[] = [];
  let cursor: string | null | undefined;
  do {
    const r: { part: ExportPart; cursor: string | null } = good(
      await host.call<Result<{ part: ExportPart; cursor: string | null }>>(
        "customers.export",
        { id: "cus_1", ...(cursor ? { cursor } : {}) },
      ),
    );
    parts.push(r.part);
    cursor = r.cursor;
  } while (cursor);
  assert.equal(parts.length, 3);
  const [file, ...others] = filesOf(parts);
  assert.equal(others.length, 0);
  const data = JSON.parse(file);
  assert.deepEqual(
    data.activity.map((a: { id: string }) => a.id),
    ["act_1", "act_2", "act_3"],
  );
  assert.equal(data.customer.number, "55");
  assert.equal(data.customer.billing, "WHMCS");
  assert.equal(data.services[0].order, "1042");
  assert.deepEqual(data.services[0].extras, { disk_gb: 5 });
  assert.equal(data.services[0].address, "n8n.apps.example.com");
  assert.equal(data.account.username, "mario");
  assert.ok(!/SECRET|https?:/.test(file));
  assert.equal((await actions(host)).length, 1, "one export, one line");
});

test("an export that starts from the middle is written down too", async () => {
  const host = hosting({ "users.export": page(9, null) });
  const user = host.deplo.addUser({ email: "mario@example.com" });
  await seed(host, { customers: [{ user_id: user.userId }] });
  good(
    await host.call<Result<unknown>>("customers.export", {
      id: "cus_1",
      cursor: "999",
    }),
  );
  assert.equal((await actions(host)).length, 1);
});

test("a customer with no account is exported with what the billing sent", async () => {
  const host = hosting();
  await seed(host, { customers: [{}, { user_id: "usr_gone" }] });
  for (const id of ["cus_1", "cus_2"]) {
    const { part, cursor } = good(
      await host.call<Result<{ part: ExportPart; cursor: string | null }>>(
        "customers.export",
        { id },
      ),
    );
    assert.equal(cursor, null);
    assert.equal((part.customer as { name: string }).name, "Mario Rossi");
    assert.deepEqual(part.activity, []);
  }
});

test("a long export is cut in files of the size a page may hand over, none lost", () => {
  const activity = (from: number) =>
    Array.from({ length: 10 }, (_, i) => ({
      id: from + i,
      message: "à".repeat(50),
    }));
  const parts = Array.from({ length: 6 }, (_, i) => ({
    ...(i ? {} : { customer: { number: "55" } }),
    activity: activity(i * 10),
  }));
  const max = 3_000;
  const files = filesOf(parts, max);
  assert.ok(files.length > 1);
  for (const f of files) assert.ok(new TextEncoder().encode(f).length <= max);
  assert.deepEqual(
    files.flatMap((f) =>
      JSON.parse(f).activity.map((a: { id: number }) => a.id),
    ),
    Array.from({ length: 60 }, (_, i) => i),
  );
  assert.equal(filesOf([{ activity: [] }]).length, 1);
});
