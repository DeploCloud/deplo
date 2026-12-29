import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { instanceBranding } from "../../db/schema/control-plane/instance";
import { activities } from "../../db/schema/control-plane/activity";
import { runWithIdentity } from "../../auth/request-context";
import { setStoredPublicBaseUrl } from "../../public-url";
import { DEFAULT_BRAND, __resetBrandForTest } from "../../branding/current";
import { loadBrand } from "../branding/store";
import { renderInstanceEmail } from "../../notify/instance-email";
import { nowIso } from "../../ids";
import {
  seedIdentity,
  TEAM_A,
  TRUNCATE_IDENTITY,
  USER_1,
} from "../identity-test-helpers";
import {
  getInstanceEmail,
  sendInstanceTestEmail,
  updateInstanceEmail,
} from "./instance-email";

const MEMBER = "user_member";
const PNG = `data:image/png;base64,${Buffer.from("x").toString("base64")}`;

let db: TestDb;
let pg: PGlite;
const realFetch = globalThis.fetch;
let sent: { url: string; body: Record<string, unknown> }[] = [];

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  setStoredPublicBaseUrl("https://panel.acme.com");
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    sent.push({ url: String(url), body: JSON.parse(String(init.body)) });
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
});

after(async () => {
  globalThis.fetch = realFetch;
  setStoredPublicBaseUrl(null);
  __resetBrandForTest();
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  sent = [];
  await pg.exec(`truncate table instance_settings, instance_branding, activities restart identity cascade;
    ${TRUNCATE_IDENTITY}`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner", isInstanceAdmin: true },
      { id: MEMBER, teamId: TEAM_A, role: "member", isInstanceAdmin: false },
    ],
  });
});

const as = <T>(userId: string, fn: () => Promise<T>) =>
  runWithIdentity({ userId, teamId: TEAM_A }, fn);

describe("the instance's own email (DEP-299)", () => {
  test("only an admin sets it, and the key never comes back", async () => {
    await assert.rejects(() =>
      as(MEMBER, () =>
        updateInstanceEmail({ provider: "resend", secret: "re_123" }),
      ),
    );
    const saved = await as(USER_1, () =>
      updateInstanceEmail({ provider: "resend", secret: "re_123" }),
    );
    assert.deepEqual(saved, {
      provider: "resend",
      smtpHost: null,
      smtpPort: null,
      smtpUser: null,
      secretSet: true,
    });
    assert.doesNotMatch(
      JSON.stringify(await as(USER_1, getInstanceEmail)),
      /re_123/,
    );
    assert.equal((await db.select().from(activities)).length, 1);
  });

  test("a new provider needs its secret again", async () => {
    await as(USER_1, () =>
      updateInstanceEmail({ provider: "resend", secret: "re_123" }),
    );
    const smtp = await as(USER_1, () =>
      updateInstanceEmail({ provider: "smtp", smtpHost: "203.0.113.5" }),
    );
    assert.equal(smtp.secretSet, false);
    await assert.rejects(
      () => as(USER_1, () => updateInstanceEmail({ provider: "resend" })),
      /Resend API key/,
    );
  });

  test("a test goes out from the brand's sender, with its logo, signature and Powered by", async () => {
    await as(USER_1, () =>
      updateInstanceEmail({ provider: "resend", secret: "re_123" }),
    );
    await assert.rejects(() => as(USER_1, sendInstanceTestEmail), /sender/);
    await db.insert(instanceBranding).values({
      id: "default",
      name: "Acme Cloud",
      logoLight: PNG,
      senderName: "Acme Cloud",
      senderAddress: "no-reply@acme.com",
      emailSignature: "The Acme team",
      updatedAt: nowIso(),
    });
    await loadBrand();
    assert.equal(
      await as(USER_1, sendInstanceTestEmail),
      `${USER_1}@example.io`,
    );
    const [mail] = sent;
    assert.equal(mail.url, "https://api.resend.com/emails");
    assert.equal(mail.body.from, '"Acme Cloud" <no-reply@acme.com>');
    assert.deepEqual(mail.body.to, [`${USER_1}@example.io`]);
    assert.match(String(mail.body.subject), /Acme Cloud/);
    const html = String(mail.body.html);
    assert.match(
      html,
      /src="https:\/\/panel\.acme\.com\/api\/brand\/logo-light\?v=/,
    );
    assert.match(html, /The Acme team/);
    assert.match(html, /Powered by Deplo/);
    assert.match(String(mail.body.text), /-- \nThe Acme team/);
  });

  test("an address in the text can be clicked, and the text around it stays text", () => {
    const { html, text } = renderInstanceEmail(
      {
        to: "a@b.io",
        subject: "s",
        text: 'Open https://a.io/x?b=1&c=2. Or "http://b.io"<i>',
      },
      {
        state: { ...DEFAULT_BRAND, name: "Acme", poweredBy: false },
        signature: null,
        logo: null,
        poweredBy: "",
      },
    );
    assert.match(
      html!,
      /Open <a href="https:\/\/a\.io\/x\?b=1&amp;c=2">https:\/\/a\.io\/x\?b=1&amp;c=2<\/a>\. Or &quot;<a href="http:\/\/b\.io">http:\/\/b\.io<\/a>&quot;&lt;i&gt;/,
    );
    assert.doesNotMatch(text, /<a /);
  });

  test("the signature is text, never markup, and Powered by goes when it is off", () => {
    const { html, text } = renderInstanceEmail(
      { to: "a@b.io", subject: "s", text: "Hello" },
      {
        state: { ...DEFAULT_BRAND, name: "Acme", poweredBy: false },
        signature: "<b>bold</b>",
        logo: null,
        poweredBy: "Powered by Deplo",
      },
    );
    assert.match(html!, /&lt;b&gt;bold&lt;\/b&gt;/);
    assert.doesNotMatch(html! + text, /Powered by|Deplo/);
  });
});
