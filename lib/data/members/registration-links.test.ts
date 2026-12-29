import { test } from "node:test";
import assert from "node:assert/strict";

import { type DbTx } from "../../db/client";
import { registrationLinks as registrationLinksTable } from "../../db/schema/control-plane/identity";
import { sha256Hex, decryptSecret } from "../../crypto";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import {
  mintRegistrationLink,
  revealRegistrationLink,
  revokeAllRegistrationLinks,
} from "./registration-links";
import {
  consumeRegistrationLink,
  getRegistrationLinkInfo,
} from "./registration-redeem";
import { asOwner, asUser, db, membersFixture } from "./members-test-helpers";

membersFixture();

test("mintRegistrationLink refuses an owner role for an existing-teams assignment", async () => {
  await seedIdentity(db);
  await assert.rejects(
    () =>
      asOwner(() =>
        mintRegistrationLink({
          mode: "existing_teams",
          teamAssignments: [
            { teamId: TEAM_A, role: "owner", capabilities: [] },
          ],
        }),
      ),
    /member or viewer/,
  );
});

const HOUR_MS = 3_600_000;

const asDbTx = (tx: unknown): DbTx => tx as DbTx;

const linkRow = (id: string, rawToken: string, hoursFromNow: number) => ({
  id,
  tokenHash: sha256Hex(rawToken),
  status: "pending",
  mode: "own_team",
  createdBy: "admin",
  usedByUsername: null,
  expiresAt: new Date(Date.now() + hoursFromNow * HOUR_MS).toISOString(),
  createdAt: new Date(Date.now() - HOUR_MS).toISOString(),
  usedAt: null,
});

test("mintRegistrationLink stamps an automatic 24h expiry", async () => {
  await seedIdentity(db);
  const before = Date.now();
  const { link } = await asOwner(() =>
    mintRegistrationLink({ mode: "own_team" }),
  );
  const after = Date.now();
  assert.match(link, /\/register\//, "the share URL carries the raw token");

  const rows = await db
    .select({ expiresAt: registrationLinksTable.expiresAt })
    .from(registrationLinksTable);
  assert.equal(rows.length, 1);
  const expiresAt = Date.parse(rows[0]!.expiresAt);

  assert.ok(
    expiresAt >= before + 24 * HOUR_MS && expiresAt <= after + 24 * HOUR_MS,
    `expected a 24h TTL, got ${(expiresAt - before) / HOUR_MS}h`,
  );
});

test("mintRegistrationLink keeps the token readable back, and the hash still matches", async () => {
  await seedIdentity(db);
  await asOwner(() => mintRegistrationLink({ mode: "own_team" }));

  const [row] = await db
    .select({
      tokenHash: registrationLinksTable.tokenHash,
      tokenEnc: registrationLinksTable.tokenEnc,
    })
    .from(registrationLinksTable);

  assert.ok(
    row!.tokenEnc,
    "the token is kept encrypted so it can be shown again",
  );
  const token = decryptSecret(row!.tokenEnc!);
  assert.notEqual(token, "", "and it decrypts");
  assert.equal(sha256Hex(token), row!.tokenHash);
});

test("revealRegistrationLink refuses a link that can no longer be used", async () => {
  await seedIdentity(db);
  await db.insert(registrationLinksTable).values([
    {
      ...linkRow("reg_used", "used-token", 12),
      status: "used",
      usedByUsername: "bob",
    },
    { ...linkRow("reg_revoked", "revoked-token", 12), status: "revoked" },
    linkRow("reg_expired", "expired-token", -1),
    linkRow("reg_legacy", "legacy-token", 12),
  ]);

  await asOwner(async () => {
    await assert.rejects(
      () => revealRegistrationLink("reg_used"),
      /already used by @bob/,
    );
    await assert.rejects(
      () => revealRegistrationLink("reg_revoked"),
      /revoked/,
    );
    await assert.rejects(
      () => revealRegistrationLink("reg_expired"),
      /expired/,
    );
    await assert.rejects(
      () => revealRegistrationLink("reg_legacy"),
      /before links could be shown again/,
    );
    await assert.rejects(
      () => revealRegistrationLink("reg_nope"),
      /not found/i,
    );
  });
});

test("revealRegistrationLink is instance-admin only", async () => {
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      {
        id: "user_plain",
        teamId: TEAM_A,
        role: "member",
        isInstanceAdmin: false,
      },
    ],
  });
  await db.insert(registrationLinksTable).values(linkRow("reg_1", "raw", 12));
  await assert.rejects(
    () => asUser("user_plain", () => revealRegistrationLink("reg_1")),
    /Only an instance admin/,
  );
});

test("revokeAllRegistrationLinks kills every pending link and nothing else", async () => {
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      {
        id: "user_plain",
        teamId: TEAM_A,
        role: "member",
        isInstanceAdmin: false,
      },
    ],
  });
  await db.insert(registrationLinksTable).values([
    linkRow("reg_mine", "mine", 12),
    { ...linkRow("reg_theirs", "theirs", 12), createdBy: "someone-else" },
    linkRow("reg_expired", "expired", -1),
    {
      ...linkRow("reg_used", "used", 12),
      status: "used",
      usedByUsername: "bob",
    },
  ]);

  await assert.rejects(
    () => asUser("user_plain", () => revokeAllRegistrationLinks()),
    /Only an instance admin/,
  );

  assert.equal(await asOwner(() => revokeAllRegistrationLinks()), 3);
  const rows = await db
    .select({
      id: registrationLinksTable.id,
      status: registrationLinksTable.status,
    })
    .from(registrationLinksTable);
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.id, r.status])), {
    reg_mine: "revoked",
    reg_theirs: "revoked",
    reg_expired: "revoked",
    reg_used: "used",
  });
  assert.equal(await asOwner(() => revokeAllRegistrationLinks()), 0);
});

test("registration-link expiry is enforced on read and at consume", async () => {
  await seedIdentity(db);
  const fresh = "fresh-raw-token";
  const stale = "stale-raw-token";
  await db
    .insert(registrationLinksTable)
    .values([linkRow("reg_fresh", fresh, 1), linkRow("reg_stale", stale, -1)]);

  assert.equal((await getRegistrationLinkInfo(fresh)).valid, true);
  assert.equal((await getRegistrationLinkInfo(stale)).valid, false);

  await assert.rejects(
    () =>
      db.transaction((tx) =>
        consumeRegistrationLink(asDbTx(tx), stale, "newbie"),
      ),
    /no longer valid/,
  );
  await db.transaction((tx) =>
    consumeRegistrationLink(asDbTx(tx), fresh, "newbie"),
  );
});
