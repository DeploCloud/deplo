import { describe, test } from "node:test";
import assert from "node:assert/strict";

import {
  bindServicePorts,
  type PortBinding,
} from "../../deploy/compose-stack/port-binding";
import { portMappings } from "../../deploy/build/compose-render";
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
