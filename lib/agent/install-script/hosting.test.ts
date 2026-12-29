import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bash, shellFn } from "./install-script-test-helpers";

const STUBS = `ok(){ :; }; warn(){ :; }; note(){ :; }; err(){ echo "ERR $*" >&2; }; exec 9>/dev/null;`;

test("a hosting proxy logs requests without query strings or headers", async () => {
  const dir = await mkdtemp(join(tmpdir(), "deplo-hosting-"));
  try {
    const out = await bash(
      `${STUBS}
       ${await shellFn("install-agent.sh", "hosting_traefik_blocks")}
       ${await shellFn("install-agent.sh", "traefik_compose")}
       hosting_traefik_blocks ${dir}
       traefik_compose /acme | sed '/^$/d'`,
    );
    assert.match(
      out,
      /--accesslog\.filepath=\/var\/log\/deplo-access\/access\.log/,
    );
    assert.match(out, /--accesslog\.fields\.headers\.defaultmode=drop/);
    assert.match(out, /--accesslog\.fields\.names\.RequestPath=keep/);
    assert.ok(out.includes(`- ${dir}/access-log:/var/log/deplo-access`));
    assert.equal(out.match(/userns_mode: "host"/g)?.length, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("an ordinary proxy logs nothing and keeps Docker's user ids", async () => {
  const out = await bash(
    `${await shellFn("install-agent.sh", "traefik_compose")}
     traefik_compose /acme | sed '/^$/d'`,
  );
  assert.doesNotMatch(out, /accesslog|userns_mode/);
});

test("the user id check refuses an unprivileged LXC container's 65536 ids", async () => {
  const fn = await shellFn("install.sh", "userns_range_too_small");
  const check = (map: string) =>
    bash(
      `userns_ids_available(){ echo $(( ${map} )); }
       ${fn}
       userns_range_too_small && echo small || echo enough`,
    );
  assert.equal((await check("65536")).trim(), "small");
  assert.equal((await check("4294967295")).trim(), "enough");
});

test("hosting merges daemon.json and keeps what the operator set", async () => {
  const dir = await mkdtemp(join(tmpdir(), "deplo-daemon-"));
  try {
    const cfg = join(dir, "daemon.json");
    await writeFile(cfg, JSON.stringify({ "log-driver": "local" }));
    const fn = (await shellFn("install.sh", "configure_docker_hosting"))
      .replace("CFG=/etc/docker/daemon.json", `CFG=${cfg}`)
      .replaceAll("mkdir -p /etc/docker", ":");
    await bash(
      `${STUBS} docker(){ return 0; }; systemctl(){ :; }; dockerd(){ return 0; }
       ${fn}
       configure_docker_hosting yes`,
    );
    assert.deepEqual(JSON.parse(await readFile(cfg, "utf8")), {
      "log-driver": "local",
      "no-new-privileges": true,
      "userns-remap": "default",
    });
    await writeFile(cfg, "{}");
    await bash(
      `${STUBS} docker(){ return 0; }; systemctl(){ :; }; dockerd(){ return 0; }
       ${fn}
       configure_docker_hosting no`,
    );
    assert.deepEqual(JSON.parse(await readFile(cfg, "utf8")), {
      "no-new-privileges": true,
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("hosting gives containers other resolvers when the host is its own", async () => {
  const dir = await mkdtemp(join(tmpdir(), "deplo-daemon-"));
  try {
    const cfg = join(dir, "daemon.json");
    const conf = join(dir, "resolv.conf");
    const fns = (
      (await shellFn("install.sh", "resolvers_only_on_host")) +
      "\n" +
      (await shellFn("install.sh", "configure_docker_hosting"))
    )
      .replace("CFG=/etc/docker/daemon.json", `CFG=${cfg}`)
      .replaceAll("/etc/resolv.conf", conf)
      .replaceAll("mkdir -p /etc/docker", ":");
    const dns = async (resolvers: string[], daemon = {}) => {
      await writeFile(conf, resolvers.map((r) => `nameserver ${r}\n`).join(""));
      await writeFile(cfg, JSON.stringify(daemon));
      await bash(
        `set -euo pipefail
         ${STUBS} docker(){ return 0; }; systemctl(){ :; }; dockerd(){ return 0; }
         ip(){ printf '%s\\n' '1: lo    inet 127.0.0.1/8 scope host lo' '1: lo    inet 10.255.255.254/32 brd 10.255.255.254 scope global lo' '2: eth0    inet6 2a01:4f8::1/64 scope global'; }
         ${fns}
         configure_docker_hosting yes`,
      );
      return JSON.parse(await readFile(cfg, "utf8")).dns;
    };
    const PUBLIC = ["1.1.1.1", "8.8.8.8"];
    assert.deepEqual(await dns(["10.255.255.254"]), PUBLIC, "WSL");
    assert.deepEqual(await dns(["2a01:4f8::1"]), PUBLIC, "its own IPv6");
    assert.deepEqual(
      await dns(["10.255.255.254"], { dns: ["10.0.0.53"] }),
      ["10.0.0.53"],
      "the operator's own stay",
    );
    assert.equal(await dns(["10.255.255.254", "9.9.9.9"]), undefined);
    assert.equal(await dns(["10.255.255.25"]), undefined, "not a prefix");
    // Docker already swaps loopback resolvers for public ones.
    assert.equal(await dns(["127.0.0.53"]), undefined);
    assert.equal(await dns([]), undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("without a remap the installer claims only what it set", async () => {
  const dir = await mkdtemp(join(tmpdir(), "deplo-daemon-"));
  try {
    const cfg = join(dir, "daemon.json");
    const fn = (await shellFn("install.sh", "configure_docker_hosting"))
      .replace("CFG=/etc/docker/daemon.json", `CFG=${cfg}`)
      .replaceAll("mkdir -p /etc/docker", ":");
    const run = (remap: string) =>
      bash(
        `${STUBS} ok(){ echo "OK $*"; }; docker(){ return 0; }; systemctl(){ :; }; dockerd(){ return 0; }
         ${fn}
         configure_docker_hosting ${remap}`,
      );
    await writeFile(cfg, "{}");
    assert.equal(
      (await run("no")).trim(),
      "OK No process in a container gains privileges",
    );
    assert.equal(
      (await run("no")).trim(),
      "OK No process in a container gains privileges",
    );
    await writeFile(cfg, "{}");
    assert.equal(
      (await run("yes")).trim(),
      "OK Docker keeps customers' containers apart own user ids, no new privileges",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a remap Docker already runs is kept, whatever the user id count", async () => {
  const dir = await mkdtemp(join(tmpdir(), "deplo-daemon-"));
  try {
    const cfg = join(dir, "daemon.json");
    await writeFile(cfg, JSON.stringify({ "userns-remap": "dockremap" }));
    const out = await bash(
      `${STUBS} warn(){ echo "WARN $*"; }; systemctl(){ :; }; dockerd(){ return 0; }
       docker(){ [ "$1" = info ] && echo '[name=seccomp,profile=builtin name=userns name=cgroupns]'; return 0; }
       userns_ids_available(){ echo 65536; }
       ${await shellFn("install.sh", "userns_range_too_small")}
       ${await shellFn("install.sh", "userns_remap_active")}
       ${(await shellFn("install.sh", "configure_docker_hosting"))
         .replace("CFG=/etc/docker/daemon.json", `CFG=${cfg}`)
         .replaceAll("mkdir -p /etc/docker", ":")}
       ${await shellFn("install.sh", "apply_hosting_docker")}
       apply_hosting_docker stop; echo applied`,
    );
    assert.equal(out.trim(), "applied");
    assert.deepEqual(JSON.parse(await readFile(cfg, "utf8")), {
      "userns-remap": "dockremap",
      "no-new-privileges": true,
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("install.sh --hosting writes DEPLO_PROFILE and userns-remap", async () => {
  const script = await readFile("install.sh", "utf8");
  assert.match(script, /--hosting\)\s+DEPLO_HOSTING=1/);
  assert.match(script, /env_put DEPLO_PROFILE hosting/);
  assert.match(script, /- DEPLO_PROFILE=\\\$\{DEPLO_PROFILE:-\}/);
  assert.match(script, /apply_hosting_docker stop\n/);
  assert.match(script, /d\["userns-remap"\] = /);
});

test("install.sh --hosting stops on a host with Deplo", async () => {
  const dir = await mkdtemp(join(tmpdir(), "deplo-env-"));
  try {
    const env = join(dir, ".env");
    const fn = await shellFn("install.sh", "resolve_hosting");
    const run = (flag: number) =>
      bash(
        `set -u; ${STUBS} note(){ echo "$*" >&2; }; ENV_FILE=${env} DEPLO_HOSTING=${flag}
         ${fn}
         resolve_hosting; echo "hosting=$DEPLO_HOSTING"`,
      );
    assert.equal((await run(1)).trim(), "hosting=1");
    await writeFile(env, "DEPLO_VERSION=1\n");
    await assert.rejects(run(1), /already runs Deplo/);
    assert.equal((await run(0)).trim(), "hosting=0");
    // A re-run of a hosting install is its update: it stays one, with or without the flag.
    await writeFile(env, "DEPLO_PROFILE=hosting\n");
    assert.equal((await run(0)).trim(), "hosting=1");
    assert.equal((await run(1)).trim(), "hosting=1");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a re-run without the flag keeps the recorded --no-userns-remap", async () => {
  const dir = await mkdtemp(join(tmpdir(), "deplo-env-"));
  try {
    const env = join(dir, ".env");
    const cfg = join(dir, "daemon.json");
    await writeFile(env, "DEPLO_PROFILE=hosting\nDEPLO_NO_USERNS_REMAP=1\n");
    await writeFile(cfg, "{}");
    await bash(
      `set -u; ${STUBS} docker(){ return 0; }; systemctl(){ :; }; dockerd(){ return 0; }
       ENV_FILE=${env} DEPLO_HOSTING=0 NO_USERNS_REMAP=0
       userns_ids_available(){ echo 65536; }
       ${await shellFn("install.sh", "resolve_hosting")}
       ${await shellFn("install.sh", "userns_range_too_small")}
       ${await shellFn("install.sh", "userns_remap_active")}
       ${(await shellFn("install.sh", "configure_docker_hosting"))
         .replace("CFG=/etc/docker/daemon.json", `CFG=${cfg}`)
         .replaceAll("mkdir -p /etc/docker", ":")}
       ${await shellFn("install.sh", "apply_hosting_docker")}
       resolve_hosting; apply_hosting_docker stop`,
    );
    assert.deepEqual(JSON.parse(await readFile(cfg, "utf8")), {
      "no-new-privileges": true,
    });
    assert.match(
      await readFile("install.sh", "utf8"),
      /env_put DEPLO_NO_USERNS_REMAP 1/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a fresh --hosting install stops on a Docker with containers", async () => {
  const dir = await mkdtemp(join(tmpdir(), "deplo-env-"));
  try {
    const env = join(dir, ".env");
    const fn = await shellFn("install.sh", "refuse_used_docker");
    const run = (containers: string, hosting = 1) =>
      bash(
        `set -Eeuo pipefail; ${STUBS} note(){ echo "$*" >&2; }; ENV_FILE=${env} DEPLO_HOSTING=${hosting}
         docker(){ printf '%s' '${containers}'; }
         ${fn}
         refuse_used_docker; echo went-on`,
      );
    await assert.rejects(run("abc123\n"), /needs a clean server/);
    assert.equal((await run("")).trim(), "went-on");
    assert.equal((await run("abc123\n", 0)).trim(), "went-on");
    // An update of a hosting install: the containers are Deplo's own.
    await writeFile(env, "DEPLO_PROFILE=hosting\n");
    assert.equal((await run("abc123\n")).trim(), "went-on");
    const script = await readFile("install.sh", "utf8");
    const at = (line: string) => script.indexOf(`\n${line}\n`);
    assert.ok(at("refuse_used_docker") > at("ensure_docker"));
    assert.ok(
      at("refuse_used_docker") < at("configure_docker_address_pools"),
      "before anything writes daemon.json",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the panel host's agent installer is told about --no-userns-remap", async () => {
  const dir = await mkdtemp(join(tmpdir(), "deplo-agent-zero-"));
  try {
    const say = 'echo "$DEPLO_HOSTING $DEPLO_NO_USERNS_REMAP"\n';
    const current = join(dir, "current.sh");
    const older = join(dir, "older.sh");
    // It reads the token as the real script does: exiting first is a SIGPIPE for printf.
    await writeFile(current, `# token-stdin\ncat > /dev/null\n${say}`);
    await writeFile(older, say);
    const out = await bash(
      `set -euo pipefail; export DEPLO_HOSTING=1; NO_USERNS_REMAP=1
       HOST_TOKEN=t AGENT_BOOTSTRAP_URL=http://127.0.0.1:3000
       ${await shellFn("install.sh", "run_agent_installer")}
       run_agent_installer ${current}
       run_agent_installer ${older}`,
    );
    assert.equal(out, "1 1\n1 1\n");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a hosting server's agent stops on a Docker with containers", async () => {
  const dir = await mkdtemp(join(tmpdir(), "deplo-agent-data-"));
  try {
    const fns = [
      await shellFn("install-agent.sh", "foreign_agent_panel"),
      await shellFn("install-agent.sh", "refuse_used_docker"),
    ].join("\n");
    const run = (containers: string[], env = "", docker = "") =>
      bash(
        `set -Eeuo pipefail; ${STUBS} note(){ echo "$*" >&2; }; pf_fail(){ echo "PF_FAIL $*"; }
         AGENT_DATA=${dir} URL=https://deplo.acme.com HOSTING=1 STORAGE_ONLY=0 IMPORT_ONLY=0 CHECK_ONLY=false FORCE=false; ${env}
         docker(){ ${docker || `printf '%s' '${containers.map((c) => `${c}\n`).join("")}'`}; }
         ${fns}
         refuse_used_docker; echo went-on`,
      );
    const used = ["abc123 /srv/shop", "def456 "];
    await assert.rejects(run(used), /has 2 container\(s\)[^]*clean server/);
    await assert.rejects(run(used, "FORCE=true"), /clean server/);
    assert.match(
      await run(used, "CHECK_ONLY=true"),
      /^PF_FAIL .*2 container\(s\)[^]*went-on\n$/,
    );
    assert.equal(await run([]), "went-on\n");
    for (const other of [
      "HOSTING=0",
      "STORAGE_ONLY=1",
      "IMPORT_ONLY=1",
      "DEPLO_REINSTALL=1",
    ])
      assert.equal(await run(used, other), "went-on\n", other);

    // What an interrupted first run left behind is Deplo's own.
    const own = [
      `a1 ${dir}/traefik`,
      `b2 ${dir}/traefik`,
      `c3 ${dir}/dns-cache`,
    ];
    assert.equal(await run(own), "went-on\n");
    await assert.rejects(run([...own, ...used]), /has 2 container\(s\)/);

    await assert.rejects(run([], "", "return 1"), /not answering/);
    assert.equal(await run([], "CHECK_ONLY=true", "return 1"), "went-on\n");

    const panel = (url: string) =>
      writeFile(join(dir, "bootstrap.env"), `DEPLO_BOOTSTRAP_URL=${url}\n`);
    await panel("https://other.acme.com");
    await assert.rejects(run(used), /clean server/);
    await panel("https://deplo.acme.com");
    assert.equal(await run(used), "went-on\n");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the agent's container check comes before anything changes the server", async () => {
  const script = await readFile("install-agent.sh", "utf8");
  const at = script.indexOf("\nrefuse_used_docker\n");
  assert.ok(at > 0);
  for (const change of [
    "\n  ensure_nat64 ||",
    "\n  ensure_docker\n",
    "\n  apply_hosting_docker warn\n",
  ])
    assert.ok(script.indexOf(change) > at, change);
});

test("an agent never gives Docker new user ids under containers already there", async () => {
  const apply = async (
    mode: string,
    containers: string,
    active = false,
    answers = 0,
  ) =>
    bash(
      `set -Eeuo pipefail; ${STUBS} warn(){ echo "WARN $*"; }; note(){ echo "NOTE $*"; }
       docker(){ [ "$1" = ps ] && printf '%s' '${containers}'; return ${answers}; }
       userns_remap_active(){ ${active}; }; userns_range_too_small(){ false; }
       configure_docker_hosting(){ echo "remap=$1"; }
       ${await shellFn("install-agent.sh", "apply_hosting_docker")}
       apply_hosting_docker ${mode}`,
    );
  assert.match(await apply("warn", "abc\n"), /^WARN [^\n]+\nremap=no\n$/);
  assert.equal(await apply("warn", "abc\n", true), "remap=keep\n");
  assert.equal(await apply("warn", ""), "remap=yes\n");
  assert.equal(await apply("stop", "abc\n"), "remap=yes\n");
  // A Docker that does not answer may hold containers: --force and a reinstall reach this too.
  for (const mode of ["warn", "stop"])
    assert.match(
      await apply(mode, "", false, 1),
      /^WARN Docker is not answering[^\n]+\nremap=no\n$/,
    );
});
