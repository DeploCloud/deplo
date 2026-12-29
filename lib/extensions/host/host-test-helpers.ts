import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runWithIdentity } from "../../auth/request-context";
import type { TestDb } from "../../db/test-harness";
import { activities } from "../../db/schema/control-plane/activity";
import { domains } from "../../db/schema/control-plane/domains";
import { envVars } from "../../db/schema/control-plane/env-vars";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import {
  installExtension,
  stageExtensionPackage,
} from "../../data/extensions/packages";
import type { SettingChange } from "../../data/extensions/settings";
import { seedApp, seedServer } from "../../data/app-graph-test-helpers";
import {
  seedBackup,
  seedDatabase,
  seedDestination,
} from "../../data/backup-test-helpers";
import {
  seedIdentity,
  type SeedUser,
  TEAM_A,
  TEAM_B,
  USER_1,
} from "../../data/identity-test-helpers";
import type { AttachHandle } from "../../attach/types";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import { encryptSecret } from "../../crypto";
import { nowIso } from "../../ids";
import { EXTENSION_ACTIONS } from "../catalog";
import { packDepx } from "../depx-test-helpers";

export const WORKER = readFileSync(
  join(import.meta.dirname, "fixture-worker.mjs"),
  "utf8",
);

export const READS = [
  "apps.list",
  "apps.read",
  "domains.read",
  "apps.env.read",
  "databases.list",
  "databases.read",
  "backups.read",
  "logs.read",
  "metrics.read",
  "activity.read",
  "team.read",
  "members.read",
  "servers.read",
] as const;

// Every function of the fixture, guarded by `view` so a member's click may run it.
const FUNCTIONS = Object.fromEntries(
  ["reads", "call", "many", "counter"].map((f) => [f, "view"]),
);

export const probeWorker = (timeoutMs: number) => ({
  entry: "worker/index.mjs",
  runtime: "quickjs",
  timeoutMs,
  memoryLimitMb: 8,
});

export const probeDepx = (over: Record<string, unknown> = {}) =>
  packDepx(
    {
      slug: "probe",
      name: "Probe",
      permissions: [
        ...READS,
        "cron",
        "storage.write",
        "net.fetch: hooks.example.com",
        "events.subscribe: deployment.succeeded",
      ],
      actions: FUNCTIONS,
      schedules: [{ id: "tick", cron: "* * * * *" }],
      // Wall clock, host calls included: room for a hundred pglite reads.
      worker: probeWorker(5_000),
      ...over,
    },
    WORKER,
  );

export const APP_A = "prj_alpha";
export const APP_B = "prj_beta";
export const DB_A = "db_alpha";
const T0 = "2026-01-01T00:00:00.000Z";

export const asAdmin = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

/** Installs a package through the same staging and install the Settings page uses. */
export async function install(
  zip: Uint8Array,
  settings?: SettingChange[],
): Promise<string> {
  return asAdmin(async () => {
    const staged = await stageExtensionPackage(zip);
    if (!staged.ok) throw new Error(staged.message);
    return (await installExtension(staged.staged.stagedId, settings)).id;
  });
}

/** Two teams, with one of everything the reads look at in team A, and beta features on. */
export async function seedInstance(
  db: TestDb,
  more: SeedUser[] = [],
): Promise<void> {
  process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-host-"));
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: "user_b", teamId: TEAM_B, role: "owner" },
      ...more,
    ],
  });
  await db.insert(instanceSettings).values({
    id: "default",
    extensionsEnabled: true,
    canaryReleases: true,
    devMode: true,
    updatedAt: nowIso(),
  });
  await seedServer(db);
  await seedApp(db, { id: APP_A });
  await seedApp(db, { id: APP_B, teamId: TEAM_B });
  await db.insert(domains).values({
    id: "dom_a",
    appId: APP_A,
    name: "alpha.example.com",
    status: "valid",
    isPrimary: true,
    ssl: true,
    createdAt: T0,
  });
  await db.insert(envVars).values([
    {
      id: "env_port",
      appId: APP_A,
      key: "PORT",
      valueEnc: encryptSecret("3000"),
      type: "plain",
      createdAt: T0,
      updatedAt: T0,
    },
    {
      id: "env_token",
      appId: APP_A,
      key: "TOKEN",
      valueEnc: encryptSecret("hunter2"),
      type: "secret",
      createdAt: T0,
      updatedAt: T0,
    },
  ]);
  await seedDatabase(db, { id: DB_A });
  await seedDestination(db, { id: "dst_a" });
  await seedBackup(db, {
    id: "bk_a",
    destinationId: "dst_a",
    databaseId: DB_A,
  });
  await db.insert(activities).values({
    id: "act_a",
    teamId: TEAM_A,
    appId: APP_A,
    type: "app",
    message: "Deployed alpha",
    actor: "someone",
    createdAt: T0,
  });
}

/** A server agent that answers the log read with two lines. */
export function fakeLogsAgent(): void {
  __setAgentConnectorForTest(
    async () =>
      ({
        listInstances: async () => [
          {
            name: `deplo-${APP_A}-web-1`,
            service: "web",
            image: "img",
            running: true,
            exposed: true,
            user: "",
            workdir: "",
            openStdin: false,
            tty: false,
            state: "running",
            health: "",
            restartCount: 0,
            startedAtUnix: 0,
          },
        ],
        followLogs: () => {
          const handle: AttachHandle = {
            onData: (cb) => {
              setTimeout(() => cb(Buffer.from("line one\nline two\n")), 5);
              return () => {};
            },
            onExit: () => {},
            write: () => {},
            close: () => {},
          };
          return handle;
        },
        hello: async () => ({ capabilities: [] }),
        close: () => {},
      }) as unknown as AgentConnection,
  );
}

export const capabilityOf = (action: (typeof READS)[number]) =>
  EXTENSION_ACTIONS[action].capability;
