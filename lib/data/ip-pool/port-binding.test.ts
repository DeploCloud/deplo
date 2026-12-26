import { describe, test } from "node:test";
import assert from "node:assert/strict";

import {
  bindServicePorts,
  type PortBinding,
} from "../../deploy/compose-stack/port-binding";
import {
  portMappings,
  rebindPortMappings,
} from "../../deploy/build/compose-render";
import { generateDatabaseCompose } from "../../deploy/database-compose";

const V4: PortBinding = {
  address: "203.0.113.20",
  owned: ["203.0.113.20", "2001:db8::20"],
  required: true,
};
const V6: PortBinding = { ...V4, address: "2001:db8::20" };
const refusal = (key: string) => (e: unknown) =>
  (e as { key?: string }).key === key;

describe("ports on a dedicated address (DEP-282)", () => {
  test("a port without an address takes the App's, IPv6 in brackets", () => {
    assert.deepEqual(
      bindServicePorts("web", ["8080:80", "53:53/udp", 9000, "${PORT}:80"], V4),
      [
        "203.0.113.20:8080:80",
        "203.0.113.20:53:53/udp",
        "203.0.113.20::9000",
        "203.0.113.20:${PORT}:80",
      ],
    );
    assert.deepEqual(bindServicePorts("web", ["8080:80", "80"], V6), [
      "[2001:db8::20]:8080:80",
      "[2001:db8::20]::80",
    ]);
    assert.deepEqual(
      bindServicePorts("web", [{ target: 80, published: 8080 }], V6),
      [{ target: 80, published: 8080, host_ip: "2001:db8::20" }],
    );
  });

  test("an address the team holds stays; any other is refused", () => {
    assert.deepEqual(bindServicePorts("web", ["[2001:db8::20]:8080:80"], V4), [
      "[2001:db8::20]:8080:80",
    ]);
    assert.throws(
      () => bindServicePorts("web", ["0.0.0.0:8080:80"], V4),
      refusal("apps.compose.portAddressNotYours"),
    );
    assert.throws(
      () =>
        bindServicePorts("web", [{ target: 80, host_ip: "198.51.100.1" }], V4),
      refusal("apps.compose.portAddressNotYours"),
    );
    assert.throws(
      () => bindServicePorts("web", ["${IP}:8080:80"], V4),
      refusal("apps.compose.portAddressFromVariable"),
    );
  });

  test("hosting refuses a port without an address of the team's; elsewhere nothing changes", () => {
    const none: PortBinding = { address: null, owned: [], required: true };
    assert.throws(
      () => bindServicePorts("web", ["8080:80"], none),
      refusal("apps.compose.portNeedsDedicatedIp"),
    );
    const standard = { ...none, required: false };
    assert.deepEqual(bindServicePorts("web", ["8080:80"], standard), [
      "8080:80",
    ]);
  });

  test("a single image's and a database's ports land on the address", () => {
    const ports = [
      { id: "prt_1", published: 8080, target: 80, protocol: "tcp" as const },
      { id: "prt_2", published: 53, target: 53, protocol: "udp" as const },
    ];
    assert.deepEqual(portMappings(ports, "2001:db8::20"), [
      "[2001:db8::20]:8080:80",
      "[2001:db8::20]:53:53/udp",
    ]);
    assert.deepEqual(portMappings(ports), ["8080:80", "53:53/udp"]);
    const db = {
      name: "deplo-pg",
      databaseId: "db_1",
      type: "postgres" as const,
      version: "16",
      username: "u",
      password: "p",
      dbName: "d",
      hostPort: 15432,
      network: "deplo-team-team_a",
    };
    assert.match(
      generateDatabaseCompose({ ...db, hostAddress: "203.0.113.20" }),
      /- "203\.0\.113\.20:15432:5432"/,
    );
    assert.match(generateDatabaseCompose(db), /- "15432:5432"/);
  });
});

describe("ports at a render after an address goes back (decision 2026-12-25)", () => {
  const GONE = "203.0.113.30";
  const render = (b: Omit<PortBinding, "drop" | "released">): PortBinding => ({
    ...b,
    drop: true,
    released: [GONE],
  });
  const written = [
    `${GONE}:8080:80`,
    { target: 53, published: 53, host_ip: GONE },
    "9000:9000",
  ];

  test("a port on the given-back address moves to the one left", () => {
    assert.deepEqual(bindServicePorts("web", written, render(V4)), [
      "203.0.113.20:8080:80",
      { target: 53, published: 53, host_ip: "203.0.113.20" },
      "203.0.113.20:9000:9000",
    ]);
  });

  test("hosting with no address left: nothing is published, nothing is refused", () => {
    const none = render({ address: null, owned: [], required: true });
    assert.deepEqual(bindServicePorts("web", [...written, 7000], none), []);
  });

  test("standard profile with no address left: back on the server's addresses", () => {
    const none = render({ address: null, owned: [], required: false });
    assert.deepEqual(bindServicePorts("web", written, none), [
      "8080:80",
      { target: 53, published: 53 },
      "9000:9000",
    ]);
  });

  test("standard profile, address taken back: only a port on the server itself stays", () => {
    const closed = {
      ...render({ address: null, owned: [], required: true }),
      keepLoopback: true,
    };
    const own = ["127.0.0.1:7000:80", { target: 80, host_ip: "::1" }];
    const open = [...written, 7000, "0.0.0.0:81:81", "${IP}:82:82"];
    assert.deepEqual(bindServicePorts("web", [...open, ...own], closed), own);
    const save = { ...closed, drop: false };
    assert.deepEqual(bindServicePorts("web", own, save), own);
    assert.throws(
      () => bindServicePorts("web", ["8080:80"], save),
      refusal("apps.compose.portNeedsDedicatedIp"),
    );
  });

  test("an address the team never held is still refused, never moved", () => {
    assert.throws(
      () => bindServicePorts("web", ["127.0.0.1:8080:80"], render(V4)),
      refusal("apps.compose.portAddressNotYours"),
    );
    const none = render({ address: null, owned: [], required: false });
    assert.deepEqual(bindServicePorts("web", ["127.0.0.1:8080:80"], none), [
      "127.0.0.1:8080:80",
    ]);
  });

  test("a single image's running ports follow the address the same way", () => {
    const running = [`${GONE}:15432:5432`, `[2001:db8::30]:53:53/udp`];
    assert.deepEqual(rebindPortMappings(running, "2001:db8::20", true), [
      "[2001:db8::20]:15432:5432",
      "[2001:db8::20]:53:53/udp",
    ]);
    assert.deepEqual(rebindPortMappings(running, null, true), []);
    assert.deepEqual(rebindPortMappings(running, null, false), [
      "15432:5432",
      "53:53/udp",
    ]);
    assert.deepEqual(rebindPortMappings(["8080:80"], "203.0.113.20", true), [
      "203.0.113.20:8080:80",
    ]);
  });
});
