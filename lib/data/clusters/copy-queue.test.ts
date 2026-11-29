import { test } from "node:test";
import assert from "node:assert/strict";

import type {
  ClusterReplicaReport,
  ClusterReplicaTable,
} from "../../infra/agent-client/connection";
import { seedApp } from "../app-graph-test-helpers";
import { databaseLab, db } from "../cluster-database-test-helpers";
import { __forgetTurns, busyWith, takeTurn, turnWait } from "./copy-turns";
import { queuedCopies } from "./replication";

databaseLab();

const MB = 1024 * 1024;
const KIT: Record<string, string> = {
  "lab-kit-a": "srv_2",
  "lab-kit-b": "srv_4",
  "lab-kit-d": "srv_4",
};
const TABLE: ClusterReplicaTable = {
  clusterId: "clu_eu",
  members: ["srv_2", "srv_3", "srv_4"].map((serverId) => ({
    serverId,
    fingerprint: "",
  })),
  entries: Object.keys(KIT).map((appId) => ({
    appId,
    slug: appId,
    volumeNames: [`deplo-${appId}-data`],
    includeFiles: false,
  })),
};

const copy = (appId: string, mb: number, held = ""): ClusterReplicaReport => ({
  appId,
  role: held ? "idle" : "receiving",
  connected: !held,
  streams: 0,
  synced: true,
  appliedAt: held ? "" : new Date().toISOString(),
  bytes: mb * MB,
  error: held,
  fromServerId: KIT[appId]!,
});

// What server-3 receives: each kit App's copy at so many MB, or held whole by the queue.
let holds = new Map<string, string>();
async function pass(mb: Record<string, number>) {
  const reports = Object.keys(KIT).map((id) =>
    holds.has(id) ? copy(id, 64, holds.get(id)) : copy(id, mb[id] ?? 64),
  );
  const q = await queuedCopies(TABLE, new Map([["srv_3", reports]]), new Map());
  holds = q.holds.get("srv_3") ?? new Map();
  return busyWith("srv_3");
}

// c44: 140 MiB fills in lab-kit-a, -b and -d a second apart reached eu-3 as d, b, a; a's copy, started, was queued again.
test("copies into one server go first come, first served, and a started one keeps its turn", async () => {
  __forgetTurns();
  holds = new Map();
  for (const [id, serverId] of Object.entries(KIT))
    await seedApp(db, { id, serverId });
  const poll = turnWait.pollMs;
  turnWait.pollMs = 5;
  const stop = new AbortController();
  let backup: Promise<() => void> | null = null;
  try {
    await pass({});
    // a has taken more than b: it started first. d has not started yet.
    assert.equal(
      await pass({ "lab-kit-a": 130, "lab-kit-b": 103 }),
      "a copy of lab-kit-a",
    );
    assert.equal(
      holds.get("lab-kit-b"),
      "Queued: 1st in line: server-3 is busy with a copy of lab-kit-a",
    );
    // A backup from server-3 asks before d's copy starts.
    backup = takeTurn(["srv_3", "srv_2"], "a backup of lab-kit-c", {
      signal: stop.signal,
    });
    await new Promise((r) => setTimeout(r, 20));
    // The next pass comes at once, and a paced copy took 4 MB since: still a's turn.
    assert.equal(
      await pass({ "lab-kit-a": 134, "lab-kit-d": 86 }),
      "a copy of lab-kit-a",
    );
    assert.equal(holds.has("lab-kit-a"), false, "a's copy is never queued");
    assert.equal(
      holds.get("lab-kit-d"),
      "Queued: 3rd in line: server-3 is busy with a copy of lab-kit-a",
    );
    assert.equal(await pass({ "lab-kit-a": 146 }), "a copy of lab-kit-a");
    // a is whole: b, which asked next, goes; then the backup; then d.
    assert.equal(await pass({ "lab-kit-a": 146 }), "a copy of lab-kit-b");
    assert.equal(await pass({ "lab-kit-b": 146 }), "a copy of lab-kit-b");
    assert.equal(await pass({ "lab-kit-b": 146 }), null);
    const release = await backup;
    assert.equal(busyWith("srv_3"), "a backup of lab-kit-c");
    assert.equal(await pass({}), "a backup of lab-kit-c");
    assert.match(
      holds.get("lab-kit-d") ?? "",
      /busy with a backup of lab-kit-c$/,
    );
    release();
    assert.equal(await pass({}), "a copy of lab-kit-d");
  } finally {
    stop.abort();
    if (backup) (await backup)();
    turnWait.pollMs = poll;
    __forgetTurns();
  }
});

// c51: a copy into eu-3 cut mid-catch-up lost its turn, and was made again 74 s later behind the sender's other copies.
test("a copy whose stream stalls or is made again keeps its turn until it caught up", async () => {
  __forgetTurns();
  for (const [id, serverId] of Object.entries(KIT))
    await seedApp(db, { id, serverId });
  const keep = turnWait.retryKeepMs;
  // lab-kit-b and -d come from server-4, whose agent says what its clock reads.
  const clock = "2026-11-29T10:01:00.000Z";
  const behind = "2026-11-29T10:00:40.000Z";
  let heldD = "";
  const pass = async (
    b: Partial<ClusterReplicaReport>,
    d: Partial<ClusterReplicaReport> = {},
  ) => {
    const reports = [
      copy("lab-kit-a", 64),
      { ...copy("lab-kit-b", 64), ...b },
      { ...copy("lab-kit-d", 64, heldD), ...d },
    ];
    const sender = [
      copy("lab-kit-a", 64),
      ...["lab-kit-b", "lab-kit-d"].map((id) => ({
        ...copy(id, 0),
        role: "sending" as const,
        clock,
      })),
    ];
    const q = await queuedCopies(
      TABLE,
      new Map([
        ["srv_3", reports],
        ["srv_4", sender],
      ]),
      new Map(),
    );
    heldD = q.holds.get("srv_3")?.get("lab-kit-d") ?? "";
    return busyWith("srv_3");
  };
  const b = (over: Partial<ClusterReplicaReport>) => ({
    bytes: 200 * MB,
    ...over,
  });
  try {
    await pass({});
    assert.equal(await pass(b({}), { bytes: 100 * MB }), "a copy of lab-kit-b");
    assert.match(heldD, /^Queued: /);
    assert.equal(
      await pass(b({ connected: false })),
      "a copy of lab-kit-b",
      "made again, it keeps its turn",
    );
    assert.equal(
      await pass(b({ caughtUpAt: behind })),
      "a copy of lab-kit-b",
      "stalled 20 s behind its sender, it keeps its turn",
    );
    assert.equal(
      await pass(b({ caughtUpAt: clock })),
      "a copy of lab-kit-d",
      "caught up, it lets the next one go",
    );
    assert.equal(
      await pass(b({ caughtUpAt: clock }), { connected: false }),
      "a copy of lab-kit-d",
    );
    // One that moved nothing for that long lets the next go, made again or not.
    turnWait.retryKeepMs = 0;
    assert.equal(
      await pass(b({ caughtUpAt: clock }), { connected: false }),
      null,
    );
  } finally {
    turnWait.retryKeepMs = keep;
    __forgetTurns();
  }
});
