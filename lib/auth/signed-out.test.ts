import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

import { fetchToken } from "@/components/extensions/call-client";
import { gql } from "../graphql-client";
import { clientText } from "../i18n/client-text";
import { __resetSignedOutForTests, checkSignedIn } from "./signed-out";

const realFetch = globalThis.fetch;
let went: string[] = [];
let asked = 0;
const at = { pathname: "/acme/settings", search: "?tab=security" };

/** `answers` are what /api/session says, the last one for ever; every other call is refused as signed out. */
function panel(...answers: (boolean | "down")[]) {
  globalThis.fetch = (async (url: string) => {
    if (url === "/api/session") {
      const signedIn = answers[Math.min(asked++, answers.length - 1)];
      return signedIn === "down"
        ? new Response("", { status: 500 })
        : Response.json({ signedIn });
    }
    if (url.startsWith("/api/extensions/"))
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    return Response.json({
      errors: [
        {
          message: "Not authorized to resolve Mutation.startTwoFactorEnrolment",
          extensions: { code: "UNAUTHENTICATED" },
        },
      ],
    });
  }) as typeof fetch;
}

beforeEach(() => {
  went = [];
  asked = 0;
  __resetSignedOutForTests();
  Object.defineProperty(globalThis, "location", {
    value: { ...at, replace: (to: string) => went.push(to) },
    configurable: true,
  });
});
afterEach(() => {
  globalThis.fetch = realFetch;
  Reflect.deleteProperty(globalThis, "location");
});

const SIGN_IN = "/login?next=%2Facme%2Fsettings%3Ftab%3Dsecurity";

test("a refused click says it plainly and goes to the sign-in page, once", async () => {
  panel(false);
  await assert.rejects(gql("{ viewer { id } }"), {
    message: clientText("signedOut"),
  });
  await checkSignedIn();
  assert.deepEqual(went, [SIGN_IN]);
  await checkSignedIn();
  assert.deepEqual(went, [SIGN_IN]);
});

test("an extension's page goes there too", async () => {
  panel(false);
  await assert.rejects(fetchToken("ext_1"), {
    code: "FORBIDDEN",
    message: clientText("signedOut"),
  });
  await checkSignedIn();
  assert.deepEqual(went, [SIGN_IN]);
});

test("a live session, a failing panel and a session just swapped all stay", async () => {
  for (const answers of [[true], ["down"], [false, true]] as const) {
    asked = 0;
    panel(...answers);
    await checkSignedIn();
    assert.deepEqual(went, []);
  }
});

test("a page that opens with no sign-in is left alone, with the server's words", async () => {
  location.pathname = "/login";
  panel(false);
  await assert.rejects(gql("{ viewer { id } }"), {
    message: /^Not authorized/,
  });
  await checkSignedIn();
  assert.equal(asked, 0);
  assert.deepEqual(went, []);
});
