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

test("a token without a team verifies, an empty team does not", () => {
  const { token, claims } = signContextToken({ ...CLAIMS, teamId: null }, T);
  assert.equal(claims.teamId, null);
  assert.deepEqual(verifyContextToken(token, T + 1), claims);
  // Signed all the same: only an explicit null means the instance area.
  for (const teamId of ["", undefined, 0]) {
    const bad = signContextToken({ ...CLAIMS, teamId: teamId as never }, T);
    assert.equal(verifyContextToken(bad.token, T + 1), null, String(teamId));
  }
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
    `${prefix}.${body}.${sig[0] === "A" ? "B" : "A"}${sig.slice(1)}`,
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
