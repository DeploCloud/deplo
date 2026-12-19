import { test } from "node:test";
import assert from "node:assert/strict";

import {
  CONTEXT_TOKEN_TTL_MS,
  signContextToken,
  verifyContextToken,
} from "./context-token";

const CLAIMS = {
  installationId: "ext_1",
  slug: "debug",
  userId: "user_1",
  sessionId: "sess_1",
  teamId: "team_a",
};
const T = 1_800_000_000_000;

test("a token verifies to its claims, with no permission in them", () => {
  const { token, claims } = signContextToken(CLAIMS, T);
  assert.match(token, /^ect1\.[\w-]+\.[\w-]+$/);
  assert.deepEqual(verifyContextToken(token, T + 1), claims);
  assert.equal(claims.expiresAt, T + CONTEXT_TOKEN_TTL_MS);
  assert.deepEqual(Object.keys(claims).sort(), [
    "expiresAt",
    "id",
    "installationId",
    "sessionId",
    "slug",
    "teamId",
    "userId",
  ]);
  assert.notEqual(signContextToken(CLAIMS, T).claims.id, claims.id);
});

test("a token is refused once ten minutes have passed", () => {
  const { token } = signContextToken(CLAIMS, T);
  assert.ok(verifyContextToken(token, T + CONTEXT_TOKEN_TTL_MS - 1));
  assert.equal(verifyContextToken(token, T + CONTEXT_TOKEN_TTL_MS), null);
});

test("a token changed anywhere, or not one, is refused", () => {
  const { token } = signContextToken(CLAIMS, T);
  const [prefix, body, sig] = token.split(".");
  const forged = Buffer.from(
    JSON.stringify({ ...CLAIMS, userId: "user_2", expiresAt: T * 2, id: "x" }),
  ).toString("base64url");
  for (const bad of [
    `${prefix}.${forged}.${sig}`,
    `${prefix}.${body}.${sig.slice(0, -2)}AA`,
    `ect2.${body}.${sig}`,
    `${prefix}.${body}`,
    "",
    null,
    42,
    "x".repeat(3_000),
  ])
    assert.equal(verifyContextToken(bad, T + 1), null, String(bad));
});

test("a token signed under another DEPLO_SECRET is refused", () => {
  const before = process.env.DEPLO_SECRET;
  process.env.DEPLO_SECRET = "another-secret-of-sixteen-plus";
  const { token } = signContextToken(CLAIMS, T);
  if (before === undefined) delete process.env.DEPLO_SECRET;
  else process.env.DEPLO_SECRET = before;
  assert.equal(verifyContextToken(token, T + 1), null);
});
