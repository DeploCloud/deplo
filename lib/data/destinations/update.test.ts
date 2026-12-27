import { test, before, after, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";

import { runWithIdentity } from "../../auth/request-context";
import { decryptSecret } from "../../crypto";
import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { backupDestination as destTable } from "../../db/schema/control-plane/backups";
import { membershipCapabilities as capabilitiesTable } from "../../db/schema/control-plane/access-control";
import {
  BACKUP_CAPABILITY,
  BACKUP_ENCRYPT_S3_CAPABILITY,
} from "../../infra/agent-client/hello-capabilities";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import { seedServer } from "../app-graph-test-helpers";
import { seedDestination } from "../backup-test-helpers";
import { TEAM_A, TEAM_B } from "../identity-test-helpers";
import {
  TRUNCATE,
  USER_STORAGE,
  asUser1,
  seedDestinationFixtures,
} from "./destinations-test-helpers";
import { updateDestination } from "./update";

let db: TestDb;
let pg: PGlite;
let probedWith: string[] = [];

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(TRUNCATE);
  await seedDestinationFixtures(db);
  await seedServer(db, "srv_probe", { provisioned: true });
  probedWith = [];
  __setAgentConnectorForTest(
    async () =>
      ({
        hello: async () => ({
          capabilities: [BACKUP_CAPABILITY, BACKUP_ENCRYPT_S3_CAPABILITY],
        }),
        s3Check: async (target: { accessKey: string; secretKey: string }) => {
          probedWith.push(`${target.accessKey}:${target.secretKey}`);
          return target.secretKey === "good"
            ? { ok: true, error: "" }
            : { ok: false, error: "SignatureDoesNotMatch" };
        },
        close: () => {},
      }) as unknown as AgentConnection,
  );
});

afterEach(() => __setAgentConnectorForTest());

const rowOf = async (id: string) =>
  (await db.select().from(destTable).where(eq(destTable.id, id)))[0]!;

test("new keys replace the old ones, are tested, and keep the encryption key", async () => {
  await seedDestination(db, { id: "dst_1", status: "error" });
  const was = await rowOf("dst_1");

  const dto = await asUser1(() =>
    updateDestination("dst_1", { accessKey: "AKIA_NEW", secretKey: "good" }),
  );

  assert.deepEqual(probedWith, ["AKIA_NEW:good"]);
  assert.equal(dto.status, "connected");
  assert.doesNotMatch(JSON.stringify(dto), /AKIA_NEW|good|Enc"/);
  const row = await rowOf("dst_1");
  assert.equal(decryptSecret(row.accessKeyEnc!), "AKIA_NEW");
  assert.equal(decryptSecret(row.secretKeyEnc!), "good");
  assert.equal(row.name, was.name);
  assert.equal(row.ageRecipient, was.ageRecipient);
  assert.equal(row.ageIdentityEnc, was.ageIdentityEnc);
});

test("keys the bucket refuses come back as a failed test, not as an error", async () => {
  await seedDestination(db, { id: "dst_1" });
  const dto = await asUser1(() =>
    updateDestination("dst_1", { accessKey: "AKIA_NEW", secretKey: "typo" }),
  );
  assert.equal(dto.status, "error");
  assert.match(dto.lastTestError ?? "", /SignatureDoesNotMatch/);
});

test("a rename touches neither the keys nor the bucket", async () => {
  await seedDestination(db, { id: "dst_1" });
  const was = await rowOf("dst_1");
  const dto = await asUser1(() =>
    updateDestination("dst_1", { name: " Offsite " }),
  );
  assert.equal(dto.name, "Offsite");
  assert.deepEqual(probedWith, []);
  assert.deepEqual(await rowOf("dst_1"), { ...was, name: "Offsite" });
});

test("half a key pair, an empty name, another team and a missing permission are refused", async () => {
  await seedDestination(db, { id: "dst_1" });
  await seedDestination(db, { id: "dst_b", teamId: TEAM_B });
  const was = [await rowOf("dst_1"), await rowOf("dst_b")];
  const keys = { accessKey: "AKIA_NEW", secretKey: "good" };

  await asUser1(async () => {
    await assert.rejects(
      updateDestination("dst_1", { accessKey: "AKIA_NEW" }),
      /Access key and secret are required/,
    );
    await assert.rejects(
      updateDestination("dst_1", { name: " " }),
      /Name is required/,
    );
    await assert.rejects(updateDestination("dst_b", keys), /not found/i);
  });
  await db
    .delete(capabilitiesTable)
    .where(
      and(
        eq(capabilitiesTable.membershipId, `mem_${USER_STORAGE}`),
        eq(capabilitiesTable.capability, "manage_backup_destinations"),
      ),
    );
  await assert.rejects(
    runWithIdentity({ userId: USER_STORAGE, teamId: TEAM_A }, () =>
      updateDestination("dst_1", keys),
    ),
    /don't have permission/,
  );

  assert.deepEqual([await rowOf("dst_1"), await rowOf("dst_b")], was);
  assert.deepEqual(probedWith, []);
});
