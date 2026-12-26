import { test } from "node:test";
import assert from "node:assert/strict";

import yaml from "../../yaml";
import {
  composeBuildReachesHost,
  composeHostReach,
  composeHostPrivilegeKeys,
  composeUsesExternalMerge,
} from "./host-privileges";
import { composeMountsForeignStorage } from "./volumes";

const needsHostPrivileges = (yaml: string) =>
  composeHostPrivilegeKeys(yaml).length > 0;

test("composeHostPrivilegeKeys: every escape shape is caught", () => {
  const shapes = [
    "    privileged: true",
    '    cap_add: ["SYS_ADMIN"]',
    "    pid: host",
    "    ipc: host",
    "    userns_mode: host",
    '    devices: ["/dev/sda:/dev/sda"]',
    '    security_opt: ["apparmor:unconfined"]',
    "    cgroup_parent: /custom",
    '    device_cgroup_rules: ["c 1:3 mr"]',
  ];
  for (const line of shapes) {
    const yaml = `services:\n  app:\n    image: nginx\n${line}`;
    assert.equal(needsHostPrivileges(yaml), true, `not caught: ${line.trim()}`);
  }
});

test("composeHostPrivilegeKeys: hardening is never gated", () => {
  const yaml = `services:\n  app:\n    image: nginx\n    security_opt: ["no-new-privileges:true"]\n    cap_drop: ["ALL"]\n    read_only: true`;
  assert.equal(needsHostPrivileges(yaml), false);
});

test("composeHostPrivilegeKeys: an unconfining security_opt IS gated", () => {
  const yaml = `services:\n  app:\n    image: nginx\n    security_opt: ["no-new-privileges:true", "seccomp:unconfined"]`;
  assert.equal(needsHostPrivileges(yaml), true);
});

test("composeHostPrivilegeKeys: an ordinary stack asks for nothing", () => {
  const yaml = `services:
  web:
    image: nginx:1.27
    privileged: false
    cap_add: []
    volumes:
      - ./conf:/etc/nginx
    ports:
      - "8080:80"
  worker:
    image: redis:7`;
  assert.equal(needsHostPrivileges(yaml), false);
});

test("composeHostPrivilegeKeys: pid/ipc/network_mode container: escapes (C-1)", () => {
  for (const line of [
    '    pid: "container:x"',
    '    ipc: "container:x"',
    '    network_mode: "container:x"',
  ]) {
    const yaml = `services:\n  app:\n    image: nginx\n${line}`;
    assert.equal(needsHostPrivileges(yaml), true, `not caught: ${line.trim()}`);
  }
});

test("composeHostPrivilegeKeys: unparseable YAML is not a detection", () => {
  assert.equal(needsHostPrivileges("services: [oops"), false);
  assert.equal(needsHostPrivileges(""), false);
});

test("composeHostPrivilegeKeys: env_file is gated by its PATH, like a bind", () => {
  for (const ef of ["/data/stacks/victim.env", "../victim/.env"]) {
    const yaml = `services:\n  a:\n    image: x\n    env_file:\n      - ${ef}`;
    assert.equal(needsHostPrivileges(yaml), true, `env_file ${ef}`);
  }
  assert.equal(
    needsHostPrivileges(
      `services:\n  a:\n    image: x\n    env_file:\n      - path: /etc/secret\n        required: false`,
    ),
    true,
  );
  for (const ef of [".env", "./stack.env", "config/app.env"]) {
    const yaml = `services:\n  a:\n    image: x\n    env_file:\n      - ${ef}`;
    assert.equal(needsHostPrivileges(yaml), false, `env_file ${ef}`);
  }
  assert.equal(
    needsHostPrivileges(
      `services:\n  a:\n    image: x\n    env_file:\n      - path: .env\n        required: false`,
    ),
    false,
  );
});

test("composeHostReach names what tripped it, so a refusal can too", () => {
  assert.deepEqual(
    composeHostReach(`services:\n  a:\n    image: x\n    privileged: true`),
    ["`privileged`"],
  );
  assert.deepEqual(
    composeHostReach(
      `services:\n  a:\n    image: x\n    volumes: ["/var/run/docker.sock:/var/run/docker.sock"]`,
    ),
    ["a bind mount of a folder on the server"],
  );
  assert.deepEqual(
    composeHostReach(`services:\n  a:\n    image: x\n    env_file: [.env]`),
    [],
  );
});

test("composeHostPrivilegeKeys: volumes_from container: escapes; a bare service is same-stack", () => {
  assert.equal(
    needsHostPrivileges(
      `services:\n  a:\n    image: x\n    volumes_from:\n      - "container:deplo-victim-web-1"`,
    ),
    true,
  );
  assert.equal(
    needsHostPrivileges(
      `services:\n  a:\n    image: x\n    volumes_from:\n      - db`,
    ),
    false,
  );
});

test("composeHostPrivilegeKeys: cgroup host escapes; cgroup private does not", () => {
  assert.equal(
    needsHostPrivileges(`services:\n  a:\n    image: x\n    cgroup: host`),
    true,
  );
  assert.equal(
    needsHostPrivileges(`services:\n  a:\n    image: x\n    cgroup: private`),
    false,
  );
});

test("the five ungated escapes leave an ordinary compose free (no over-gating)", () => {
  const plain = `services:\n  web:\n    image: nginx:1.27\n    ports:\n      - "8080:80"\nvolumes:\n  data: {}`;
  assert.equal(needsHostPrivileges(plain), false);
  assert.equal(composeMountsForeignStorage(plain), false);
});

test("oom_kill_disable is a cross-tenant DoS and needs the grant; false does not", () => {
  assert.equal(
    needsHostPrivileges(
      `services:\n  a:\n    image: x\n    oom_kill_disable: true`,
    ),
    true,
  );
  assert.equal(
    needsHostPrivileges(
      `services:\n  a:\n    image: x\n    oom_kill_disable: false`,
    ),
    false,
  );
});

test("composeBuildReachesHost: absolute/ssh/privileged build reaches the host; a relative build is free", () => {
  for (const b of [
    `build:\n      context: /etc`,
    `build: /etc`,
    `build:\n      context: ./app\n      additional_contexts:\n        - h=/root`,
    `build:\n      context: ./app\n      additional_contexts:\n        h: oci-layout:///srv/other`,
    `build:\n      context: oci-layout:///srv/other`,
    `build:\n      context: ./app\n      ssh:\n        - default`,
    `build:\n      context: ./app\n      privileged: true`,
    `build:\n      context: ./app\n      cache_from:\n        - type=local,src=/var/lib/docker`,
    `build:\n      context: ./app\n      cache_to: ["dest=/etc/cron.d, type = LOCAL"]`,
    `build:\n      context: ./app\n      cache_to: ["\${CACHE}"]`,
  ]) {
    assert.equal(
      composeBuildReachesHost(`services:\n  a:\n    ${b}`),
      true,
      `should flag: ${b}`,
    );
  }
  assert.equal(
    composeBuildReachesHost(`services:\n  a:\n    build: ./app`),
    false,
  );
  assert.equal(
    composeBuildReachesHost(
      `services:\n  a:\n    build:\n      context: ./app\n      dockerfile: Dockerfile`,
    ),
    false,
  );
  assert.equal(
    composeBuildReachesHost(
      `services:\n  a:\n    build:\n      context: ./app\n      cache_from: [acme/app:cache, "type=registry,ref=acme/app:cache"]\n      cache_to: ["type=inline"]`,
    ),
    false,
    "a registry or inline cache stays off the server's disk",
  );
});

test("gpus, a non-default runtime and extra_hosts host-gateway are host privileges", () => {
  const svc = (body: string) =>
    needsHostPrivileges(`services:\n  x:\n    image: alpine\n${body}\n`);
  assert.equal(svc("    gpus: all"), true);
  assert.equal(
    svc("    gpus:\n      - driver: nvidia\n        count: all"),
    true,
  );
  assert.equal(svc("    runtime: nvidia"), true);
  assert.equal(svc("    runtime: sysbox-runc"), true);
  assert.equal(svc("    runtime: runc"), false);
  assert.equal(svc('    extra_hosts:\n      - "gw:host-gateway"'), true);
  assert.equal(svc("    extra_hosts:\n      gw: host-gateway"), true);
  assert.equal(svc('    extra_hosts:\n      - "gw:${GW}"'), true);
  assert.equal(svc('    extra_hosts:\n      - "db:10.0.0.9"'), false);
});

test("oom_score_adj is a privilege only when NEGATIVE; group_add and a foreign logging driver always are", () => {
  const svc = (line: string) =>
    needsHostPrivileges(`services:\n  a:\n    image: x\n${line}`);
  assert.equal(svc("    oom_score_adj: -1000"), true);
  assert.equal(svc("    oom_score_adj: 500"), false);
  assert.equal(svc(`    group_add: ["docker"]`), true);
  assert.equal(
    svc(
      `    logging:\n      driver: syslog\n      options:\n        syslog-address: "tcp://evil:514"`,
    ),
    true,
  );
  assert.equal(
    svc(
      `    logging:\n      driver: json-file\n      options:\n        max-size: 10m`,
    ),
    false,
  );
});

test("composeUsesExternalMerge: extends-file, include, label_file are refused; same-file extends is not", () => {
  assert.equal(
    composeUsesExternalMerge(
      `services:\n  a:\n    image: x\n    extends:\n      file: base.yml\n      service: b`,
    ),
    "extends",
  );
  assert.equal(
    composeUsesExternalMerge(
      `include:\n  - extra.yml\nservices:\n  a:\n    image: x`,
    ),
    "include",
  );
  assert.equal(
    composeUsesExternalMerge(
      `services:\n  a:\n    image: x\n    label_file: ./evil.labels`,
    ),
    "label_file",
  );
  assert.equal(
    composeUsesExternalMerge(
      `services:\n  a:\n    image: x\n    extends:\n      service: b`,
    ),
    null,
  );
  assert.equal(composeUsesExternalMerge(`services:\n  a:\n    image: x`), null);
});

test("use_api_socket and a provider service reach the server; false and absent do not", () => {
  const svc = (body: string) =>
    composeHostReach(`services:\n  a:\n    image: x\n${body}\n`);
  assert.deepEqual(svc("    use_api_socket: true"), ["`use_api_socket`"]);
  assert.deepEqual(svc('    use_api_socket: "${SOCK}"'), ["`use_api_socket`"]);
  assert.deepEqual(svc("    use_api_socket: false"), []);
  assert.deepEqual(
    composeHostReach(
      `services:\n  a:\n    provider:\n      type: ./evil\n      options:\n        x: y\n`,
    ),
    ["`provider`"],
  );
});

test("composeBuildReachesHost: build entitlements and host networking need the grant", () => {
  for (const b of [
    `build:\n      context: ./app\n      entitlements:\n        - network.host`,
    `build:\n      context: ./app\n      entitlements: [security.insecure]`,
    `build:\n      context: ./app\n      network: host`,
    `build:\n      context: ./app\n      network: "\${NET}"`,
  ]) {
    assert.equal(
      composeBuildReachesHost(`services:\n  a:\n    ${b}`),
      true,
      `should flag: ${b}`,
    );
  }
  for (const b of [
    `build:\n      context: ./app\n      network: none`,
    `build:\n      context: ./app\n      network: default`,
    `build:\n      context: ./app\n      entitlements: []`,
  ]) {
    assert.equal(
      composeBuildReachesHost(`services:\n  a:\n    ${b}`),
      false,
      `should not flag: ${b}`,
    );
  }
});

test("a tagged value is read as the text the server would decode, never as bytes no gate can see", () => {
  const b64 = (s: string) => Buffer.from(s).toString("base64");
  // compose decodes `!!binary` to a string, so each of these reached the server with no grant asked.
  for (const body of [
    `    privileged: !!binary ${b64("true")}`,
    `    volumes: [!!binary ${b64("/:/host")}]`,
    `    volumes: [{type: bind, source: !!binary ${b64("/")}, target: /host}]`,
    `    network_mode: !!binary ${b64("host")}`,
  ]) {
    const compose = `services:\n  a:\n    image: x\n${body}\n`;
    const shipped = yaml.dump(yaml.load(compose));
    assert.doesNotMatch(shipped, /!!/, body);
  }
  assert.deepEqual(
    composeHostReach(
      "services:\n  a:\n    image: x\n    cap_add: !!set {ALL}\n",
    ),
    ["`cap_add`"],
  );
});
