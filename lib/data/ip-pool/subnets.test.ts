import { test } from "node:test";
import assert from "node:assert/strict";

import { eq } from "drizzle-orm";

import { ipAssignments } from "../../db/schema/control-plane/network";
import { teams } from "../../db/schema/control-plane/identity";
import { runWithIdentity } from "../../auth/request-context";
import { seedServer, SERVER_1 } from "../app-graph-test-helpers";
import { TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import {
  __resetAgentAddressesForTest,
  __setAgentAddressesForTest,
} from "../servers/addresses";
import { onHosting } from "../../test/on-hosting";
import { assignAddressAs } from "./assign";
import { releaseAddressAs } from "./release";
import { portBindingFor } from "./binding";
import { readAddressPool, teamNetwork, writePoolAddress } from "./pool";
import { db, releaseFixture } from "./release-ports-test-helpers";
import {
  leaveAddress,
  readSubnets,
  removeSubnet,
  takeAddress,
  teamSubnets,
  writeSubnet,
} from "./subnets";

releaseFixture();

const BY = { actor: "hosting" };
const CIDR = "198.51.100.0/29";
const at = (n: number) => `198.51.100.${n}`;
const set = (use: "shared" | "dedicated" | "team", teamId?: string) =>
  writeSubnet({ serverId: SERVER_1, cidr: CIDR, use, teamId }, BY);
const give = (address: string, teamId: string) =>
  assignAddressAs({ serverId: SERVER_1, address, teamId }, BY);
const refusal = (key: string) => (e: unknown) =>
  (e as { key?: string }).key === `servers.ipPool.${key}`;
const customer = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);
const only = async () => (await readSubnets(SERVER_1))[0]!;

function onServer(
  addresses: string[],
  run: () => Promise<void>,
  outgoing?: string[],
) {
  return async () => {
    __setAgentAddressesForTest(async () => addresses, outgoing);
    try {
      await onHosting(run);
    } finally {
      __resetAgentAddressesForTest();
    }
  };
}

test(
  "the server's own subnet leaves out network, gateway and broadcast, a routed one nothing",
  onServer([at(2)], async () => {
    await set("dedicated");
    const own = await only();
    assert.deepEqual(own.leftOut.sort(), [at(0), at(1), at(7)]);
    assert.deepEqual([own.size, own.held, own.nextFree], [4, 0, at(3)]);
    await writeSubnet(
      { serverId: SERVER_1, cidr: "203.0.114.9/30", use: "dedicated" },
      BY,
    );
    const routed = (await readSubnets(SERVER_1))[1]!;
    assert.deepEqual(
      [routed.cidr, routed.leftOut, routed.size, routed.nextFree],
      ["203.0.114.8/30", [], 4, "203.0.114.8"],
    );
  }),
);

test(
  "a dedicated subnet lists what it can give, and one left out is not given",
  onServer([at(2)], async () => {
    await set("dedicated");
    const free = async () =>
      (await readAddressPool(SERVER_1))
        .filter((a) => a.kind === "dedicated" && !a.holder)
        .map((a) => a.address);
    assert.deepEqual(await free(), [3, 4, 5, 6].map(at));
    await writePoolAddress(SERVER_1, at(3), null, BY);
    assert.deepEqual(await free(), [4, 5, 6].map(at));
    await assert.rejects(give(at(3), TEAM_A), refusal("notDedicated"));
    await writePoolAddress(SERVER_1, at(3), "dedicated", BY);
    const id = await give(at(3), TEAM_A);
    assert.equal((await only()).held, 1);
    await assert.rejects(set("shared"), refusal("subnetInUse"));
    await assert.rejects(
      removeSubnet(SERVER_1, CIDR, BY),
      refusal("subnetInUse"),
    );
    await releaseAddressAs(id, BY);
    assert.deepEqual(await free(), [3, 4, 5, 6].map(at));
    await removeSubnet(SERVER_1, CIDR, BY);
    assert.deepEqual(await readSubnets(SERVER_1), []);
    assert.ok(
      (await readAddressPool(SERVER_1)).every((a) => !a.kind && !a.subnet),
    );
  }),
);

test(
  "behind NAT the server's own address is the private one it leaves from, never a customer's",
  onServer(
    [at(2)],
    async () => {
      await set("dedicated");
      const own = await only();
      assert.deepEqual(own.leftOut.sort(), [at(0), at(1), at(7)]);
      assert.deepEqual([own.size, own.nextFree], [5, at(2)]);
      const pool = await readAddressPool(SERVER_1);
      assert.deepEqual(
        pool.filter((a) => a.usual).map((a) => [a.address, a.onServer]),
        [["10.77.0.10", true]],
      );
      await writeSubnet(
        { serverId: SERVER_1, cidr: "10.77.0.8/29", use: "dedicated" },
        BY,
      );
      const local = (await readSubnets(SERVER_1))[1]!;
      assert.deepEqual([local.size, local.nextFree], [4, "10.77.0.11"]);
    },
    ["10.77.0.10"],
  ),
);

test(
  "two subnets never overlap, on any server",
  onServer([], async () => {
    await seedServer(db, "srv_2", { provisioned: true });
    await set("dedicated");
    await assert.rejects(
      writeSubnet(
        { serverId: "srv_2", cidr: "198.51.100.4/30", use: "team" },
        BY,
      ),
      refusal("subnetOverlaps"),
    );
    for (const cidr of ["198.51.100.1", "127.0.0.0/24"])
      await assert.rejects(
        writeSubnet({ serverId: SERVER_1, cidr, use: "shared" }, BY),
      );
  }),
);

test(
  "a team's own subnet is for its Apps alone, and it chooses which",
  onServer([at(2)], async () => {
    await set("team", TEAM_A);
    await assert.rejects(give(at(4), TEAM_B), refusal("notDedicated"));
    assert.ok(
      (await readAddressPool(SERVER_1)).every((a) => a.kind !== "dedicated"),
      "no order takes one of its addresses",
    );
    const [mine] = await customer(teamSubnets);
    assert.deepEqual(
      [mine!.cidr, mine!.nextFree, mine!.apps.some((a) => a.id === "prj_web")],
      [CIDR, at(3), true],
    );
    const id = await customer(() =>
      takeAddress({ serverId: SERVER_1, address: at(4), appId: "prj_web" }),
    );
    const web = { id: "prj_web", teamId: TEAM_A, serverId: SERVER_1 };
    assert.equal((await portBindingFor(web))?.address, at(4));
    assert.deepEqual(
      (await customer(teamNetwork)).addresses.map((a) => a.assignmentId),
      [id],
    );
    for (const address of [at(1), "203.0.113.200"])
      await assert.rejects(
        customer(() =>
          takeAddress({ serverId: SERVER_1, address, appId: null }),
        ),
        refusal("notYours"),
      );
    await customer(() => leaveAddress(id));
    assert.ok((await db.select().from(ipAssignments))[0]!.releasedAt);
  }),
);

test(
  "what staff gave one by one is not the customer's to leave, and a deleted team leaves its subnet waiting",
  onServer([at(2)], async () => {
    await set("dedicated");
    const id = await give(at(5), TEAM_A);
    assert.deepEqual(
      (await customer(teamNetwork)).addresses.map((a) => a.assignmentId),
      [null],
    );
    await assert.rejects(
      customer(() => leaveAddress(id)),
      refusal("notYours"),
    );
    await assert.rejects(
      customer(() =>
        takeAddress({ serverId: SERVER_1, address: at(6), appId: null }),
      ),
      refusal("notYours"),
    );
    await releaseAddressAs(id, BY);
    await set("team", TEAM_B);
    await db.delete(teams).where(eq(teams.id, TEAM_B));
    const left = await only();
    assert.deepEqual([left.use, left.team], ["team", null]);
    await assert.rejects(give(at(5), TEAM_A), refusal("notDedicated"));
  }),
);

test(
  "everybody's address stays shared in a subnet given one by one",
  onServer([at(2), at(3)], async () => {
    await writePoolAddress(SERVER_1, at(2), "shared", BY);
    await set("dedicated");
    const kinds = new Map(
      (await readAddressPool(SERVER_1)).map((a) => [a.address, a.kind]),
    );
    assert.deepEqual(
      [kinds.get(at(2)), kinds.get(at(3))],
      ["shared", "dedicated"],
    );
    await set("shared");
    assert.deepEqual(
      (await readAddressPool(SERVER_1))
        .filter((a) => a.kind)
        .map((a) => [a.address, a.kind]),
      [
        [at(2), "shared"],
        [at(3), "shared"],
      ],
    );
  }),
);
