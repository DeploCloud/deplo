import { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { graphql } from "graphql";
import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { session as sessionTable } from "../../db/schema/auth";
import { accountLinks } from "../../db/schema/control-plane/account-links";
import { extensionUserGrants } from "../../db/schema/control-plane/extensions";
import { makeBrowser } from "../../auth/browser-test-helpers";
import { getCurrentUser } from "../../auth/current-user";
import { runWithIdentity } from "../../auth/request-context";
import { login } from "../../auth/sign-in";
import { __resetBrandForTest } from "../../branding/current";
import { schema } from "../../graphql/schema";
import { UserError } from "../../i18n/user-error";
import { nowIso } from "../../ids";
import { setStoredPublicBaseUrl } from "../../public-url";
import { invalidateFrozen } from "../deplo-move/freeze";
import { seedIdentity, TEAM_A, TEAM_B } from "../identity-test-helpers";
import { createPendingUser } from "./activation";
import { issueLoginLink } from "./login-link";
import * as route from "@/app/api/login-link/[token]/route";

export const PANEL = "https://deplo.example.com";
export const STAFF = "user_staff";
export const CUSTOMER = "user_customer";
export const OTHER = "user_other";
export const PASSWORD = "password1";
export const CHOSEN = "Corr3ct-Horse!";

export let db: TestDb;
export let pg: PGlite;
const realFetch = globalThis.fetch;
export let mails: { to: string[]; subject: string; text: string }[] = [];

export const as = <T>(userId: string, teamId: string, fn: () => Promise<T>) =>
  runWithIdentity({ userId, teamId }, fn);
export const staff = <T>(fn: () => Promise<T>) => as(STAFF, TEAM_B, fn);

export const says = (key: string) => (e: unknown) =>
  e instanceof UserError && e.key === key;

export const tokenOf = (url: string) =>
  new URL(url).pathname.split("/").at(-1)!;
export const sessionsOf = (userId: string) =>
  db.select().from(sessionTable).where(eq(sessionTable.userId, userId));
export const expire = () =>
  db.update(accountLinks).set({ expiresAt: "2026-01-01T00:00:00.000Z" });

export const pending = () =>
  staff(() =>
    createPendingUser({
      email: "Ada@Acme.com ",
      name: "Ada Lovelace",
      locale: "it",
    }),
  );
export const loginLink = async (
  userId = CUSTOMER,
  target: Parameters<typeof issueLoginLink>[1] = { teamId: TEAM_A },
) => tokenOf((await staff(() => issueLoginLink(userId, target))).url);

export type Browser = ReturnType<typeof makeBrowser>;
export async function open(browser: Browser, token: string) {
  const res = await browser.visit(() =>
    route.GET(
      new Request(`${PANEL}/api/login-link/${token}`, {
        headers: browser.headers(),
      }),
      { params: Promise.resolve({ token }) },
    ),
  );
  return { status: res.status, to: res.headers.get("location") };
}
export const whoIsIn = (browser: Browser) =>
  browser.visit(async () => (await getCurrentUser())?.id ?? null);
export async function signedIn(userId: string, browser = makeBrowser()) {
  const res = await browser.visit(() =>
    login(`${userId}@example.io`, PASSWORD),
  );
  assert.ok(res.ok, "fixture: the password sign-in works");
  return browser;
}
export const mutate = (
  browser: Browser,
  source: string,
  variableValues: Record<string, unknown>,
) =>
  browser.visit(() =>
    graphql({ schema, source, variableValues, contextValue: {} }),
  );

export const grant = (userId: string) =>
  db.insert(extensionUserGrants).values({
    userId,
    permission: "ext.hosting.support",
    grantedAt: nowIso(),
  });

/** What a test sets before it acts, and what the fakes saw. */
export const fake = {
  mailWorks: true,
};

/** Registers the database, the fakes and what each test starts from. */
export function accountLinksFixture(): void {
  before(async () => {
    ({ db, pg } = await makeTestDb());
    __setTestDb(db);
    setStoredPublicBaseUrl(PANEL);
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      // Have I Been Pwned: an empty range, so no password is refused for it.
      if (!String(url).includes("resend")) return new Response("");
      if (!fake.mailWorks) return new Response("no", { status: 500 });
      mails.push(JSON.parse(String(init!.body)));
      return new Response("{}");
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
    mails = [];
    fake.mailWorks = true;
    await truncateAll(pg);
    invalidateFrozen();
    await seedIdentity(db, {
      users: [
        { id: STAFF, teamId: TEAM_B, role: "owner", isInstanceAdmin: true },
        { id: CUSTOMER, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
        { id: OTHER, teamId: TEAM_A, role: "member" },
      ],
    });
  });
}
