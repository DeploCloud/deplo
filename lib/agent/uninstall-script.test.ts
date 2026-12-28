import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SUSPENDED_PAGE_SERVICE } from "../deploy/suspended-page-stack";
import { renderUninstallScript } from "./uninstall-script";
import { uninstallCommand } from "./bootstrap";
import { bash, shellFn } from "./install-script/install-script-test-helpers";

test("the uninstall command is a copy-and-run one-liner that only asks for --yes", () => {
  assert.equal(
    uninstallCommand({ baseUrl: "https://deplo.example" }),
    "curl -fsSL 'https://deplo.example/uninstall.sh' --output ~/deplo-uninstall.sh && $(command -v sudo) bash ~/deplo-uninstall.sh --yes --agent-only",
  );
  assert.doesNotMatch(uninstallCommand({ baseUrl: "https://x" }), /purge-data/);
  assert.match(uninstallCommand({ baseUrl: "https://x" }), /--agent-only/);
});

test("removes the agent service, binary, state, proxy and network", async () => {
  const script = await renderUninstallScript();

  assert.match(script, /systemctl disable --now deplo-agent/);
  // The restart drop-in goes with the unit (ADR-0043).
  assert.match(script, /rm -rf "\$UNIT" "\$UNIT\.d"/);
  assert.match(script, /AGENT_BIN="\/usr\/local\/bin\/deplo-agent"/);
  assert.match(script, /rm -rf "\$AGENT_DATA"/);
  assert.match(script, /docker network rm "\$n"/);
  assert.match(script, /--filter label=deplo\.managed=true/);
  assert.match(script, /deplo-traefik/);
  assert.match(script, /deplo-ssh-gateway/);
  assert.match(script, /--filter label=deplo\.builder;/);
  assert.match(script, /--filter label=deplo\.team-builder;/);
  assert.match(
    script,
    new RegExp(`NAMED_CONTAINERS=\\([^)]*\\b${SUSPENDED_PAGE_SERVICE}\\b`),
  );
});

test("removes the control plane, by compose, before Traefik goes away under it", async () => {
  const script = await renderUninstallScript();

  assert.match(script, /DEPLO_DIR="\/opt\/deplo"/);
  assert.match(script, /docker compose -f "\$CP_COMPOSE"/);
  assert.match(script, /docker compose -f "\$CP_TRAEFIK_COMPOSE"/);
  assert.match(script, /DOWN_ARGS=\(down --remove-orphans\)/);
  assert.match(
    script,
    /"\$PURGE" = true \] && DOWN_ARGS=\(down -v --remove-orphans\)/,
  );
  assert.match(
    script,
    /CP_CONTAINERS=\(deplo-deplo-1 deplo-postgres-1 traefik-deplo-socket-proxy-1\)/,
  );

  const guardAt = script.indexOf('if [ "$AGENT_ONLY" = true ]; then');
  const downAt = script.indexOf('docker compose -f "$CP_COMPOSE"');
  assert.ok(guardAt > 0, "the --agent-only guard must exist");
  assert.ok(
    downAt > guardAt,
    "the control-plane teardown must sit inside the --agent-only guard",
  );
});

test("the served script defaults to removing everything, /uninstall-agent.sh does not", async () => {
  const full = await renderUninstallScript();
  const agentOnly = await renderUninstallScript({ agentOnly: true });

  assert.match(full, /\nAGENT_ONLY=false\n/);
  assert.doesNotMatch(full, /\nAGENT_ONLY=true\n/);
  assert.match(agentOnly, /\nAGENT_ONLY=true\n/);
  assert.doesNotMatch(agentOnly, /\nAGENT_ONLY=false\n/);
  assert.equal(
    agentOnly.replace("\nAGENT_ONLY=true\n", "\nAGENT_ONLY=false\n"),
    full,
  );
});

test("is a dry run unless --yes, and never deletes data without --purge-data", async () => {
  const script = await renderUninstallScript();

  assert.match(script, /APPLY=false/);
  assert.match(script, /--yes\|-y\)\s+APPLY=true/);
  assert.match(script, /DRY RUN/);

  const purgeAt = script.indexOf('if [ "$PURGE" = true ]');
  assert.ok(purgeAt > 0, "the --purge-data branch must exist");
  const beforePurge = script.slice(0, purgeAt);
  assert.doesNotMatch(beforePurge, /docker volume rm/);
  assert.doesNotMatch(beforePurge, /docker rmi/);
  assert.doesNotMatch(beforePurge, /rm -rf \/data/);
  assert.doesNotMatch(beforePurge, /rm -rf "\$DEPLO_DIR"/);
  // /data/tools may hold somebody else's files: only the agent's own go.
  assert.match(script.slice(purgeAt), /\/data\/tools\/\{railpack,syft\}-\*/);
  assert.doesNotMatch(script, /rm -rf [^\n]*\/data\/tools /);

  const backupsAt = script.indexOf('if [ "$PURGE_BACKUPS" = true ]');
  assert.ok(backupsAt > 0, "the --purge-backups branch must exist");
  assert.doesNotMatch(script.slice(0, backupsAt), /rm -rf \/data\/backups/);
});

test("--agent-only leaves the control plane's own volumes and directory alone", async () => {
  const script = await renderUninstallScript();

  assert.match(
    script,
    /\[ "\$AGENT_ONLY" = true \] \|\| \[ -f "\$CP_COMPOSE" \] \|\| CP_VOLUME="deplo_deplo-postgres"/,
  );
  assert.match(
    script,
    /\[ "\$AGENT_ONLY" != true \] && \[ -d "\$DEPLO_DIR" \]/,
  );
});

test("takes only the networks and volumes of Deplo's own stacks", async () => {
  const dir = await mkdtemp(join(tmpdir(), "deplo-uninstall-"));
  try {
    await mkdir(join(dir, "bin"));
    await mkdir(join(dir, "stacks"));
    await writeFile(join(dir, "stacks", "old.yml"), "");
    await writeFile(
      join(dir, "bin", "docker"),
      `#!/bin/bash
case "$1 $2" in
  "ps -a") printf 'deplo-web\\ndeplo-db\\n' ;;
  "volume ls") printf '%s\\n' "deplo-web_data deplo-web" "deplo-web-uploads " \\
    "deplo-db_db-data deplo-db" "deplo-old-files " "deplo-myproject_data deplo-myproject" \\
    "deplo-myproject-x " "deplo_deplo-postgres deplo" "other_data other" \\
    "deplo.builder " "deplo-builder-team_1f " "deplo-builder-mine " ;;
  "network ls") printf '%s\\n' "bridge " "deplo-web_backend deplo-web" "deplo-team-team_1f " \\
    "deplo-env-environ_2a " "deplo-preview-web__pr-7 " "deplo-team-mine " \\
    "deplo-myproject_default deplo-myproject" ;;
esac
`,
      { mode: 0o755 },
    );
    const out = await bash(
      `set -Eeuo pipefail
STACKS_DIR=${dir}/stacks
${await shellFn("uninstall.sh", "deplo_projects")}
${await shellFn("uninstall.sh", "deplo_volumes")}
${await shellFn("uninstall.sh", "deplo_networks")}
echo "networks: $(deplo_networks | tr '\\n' ' ')"
echo "agent: $(deplo_volumes | tr '\\n' ' ')"
echo "full: $(deplo_volumes deplo_deplo-postgres | tr '\\n' ' ')"`,
      join(dir, "bin"),
    );
    assert.equal(
      out,
      "networks: deplo-web_backend deplo-team-team_1f deplo-env-environ_2a deplo-preview-web__pr-7 \n" +
        "agent: deplo-web_data deplo-web-uploads deplo-db_db-data deplo-old-files deplo.builder deplo-builder-team_1f \n" +
        "full: deplo-web_data deplo-web-uploads deplo-db_db-data deplo-old-files deplo_deplo-postgres deplo.builder deplo-builder-team_1f \n",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("takes the takeover's worker away, or it brings Deplo back at boot", async () => {
  const script = await renderUninstallScript();
  const at = script.indexOf(
    'if [ "$AGENT_ONLY" != true ] && [ -f "$TAKEOVER_UNIT" ]; then',
  );
  assert.ok(at > 0, "the takeover unit is removed outside --agent-only");
  const block = script.slice(at, script.indexOf("\nfi\n", at));
  assert.match(block, /run systemctl disable --now deplo-takeover/);
  assert.match(block, /run rm -f "\$TAKEOVER_UNIT"/);
  assert.match(
    script,
    /TAKEOVER_UNIT="\/etc\/systemd\/system\/deplo-takeover\.service"/,
  );
});

test("never uninstalls Docker or rewrites its configuration", async () => {
  const script = await renderUninstallScript();

  assert.doesNotMatch(script, /get\.docker\.com/);
  assert.doesNotMatch(script, /apt-get (remove|purge).*docker/);
  assert.doesNotMatch(script, /systemctl disable --now docker\b/);
  assert.match(script, /Docker Engine/);

  assert.doesNotMatch(script, /systemctl restart docker/);
  assert.doesNotMatch(script, /(mv|cp|rm)[^\n]*daemon\.json/);
  assert.match(script, /daemon\.json\.deplo-bak/);
});

test("takes deplo-clat away and puts the DNS resolvers NAT64 replaced back", async () => {
  const script = await renderUninstallScript();

  assert.match(script, /systemctl disable --now deplo-clat/);
  assert.match(
    script,
    /rm -f \/etc\/systemd\/system\/deplo-clat\.service \/usr\/local\/sbin\/deplo-clat/,
  );
  assert.match(
    script,
    /rm -f \/etc\/systemd\/resolved\.conf\.d\/deplo-nat64\.conf/,
  );
  assert.match(script, /run mv "\$f\.deplo-bak" "\$f"/);
});

test("takes the agent's firewall tables and keeps its router advert settings", async () => {
  const dir = await mkdtemp(join(tmpdir(), "deplo-uninstall-"));
  try {
    await mkdir(join(dir, "bin"));
    await writeFile(
      join(dir, "bin", "nft"),
      `#!/bin/bash
[ "$1" = list ] && [ "$4" = deplo_egress ] && exit 1
echo "nft $*" >> ${dir}/nft.log`,
      { mode: 0o755 },
    );
    const fn = await shellFn("uninstall.sh", "remove_agent_network_rules");
    await bash(
      `set -Eeuo pipefail
       step(){ :; }; applied(){ :; }; run(){ "$@"; }
       ${fn}
       remove_agent_network_rules`,
      join(dir, "bin"),
    );
    const log = await readFile(join(dir, "nft.log"), "utf8");
    assert.match(log, /nft delete table inet deplo_bw\n/);
    assert.match(log, /nft delete table inet deplo_hostguard\n/);
    assert.doesNotMatch(log, /delete table inet deplo_egress/);
    // Docker keeps IPv6 forwarding on: without the router advert files the host loses its route.
    const script = await readFile("uninstall.sh", "utf8");
    assert.doesNotMatch(
      script,
      /60-deplo-ipv6-ra|sysctl\.d(?!\/60-deplo-inotify\.conf\n)/,
    );
    assert.match(script, /rm -f \/etc\/sysctl\.d\/60-deplo-inotify\.conf\n/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the uninstaller gives back the dedicated addresses the agent put on the server", async () => {
  const dir = await mkdtemp(join(tmpdir(), "deplo-addresses-"));
  try {
    const unit = join(dir, "deplo-addresses.service");
    await writeFile(
      unit,
      [
        "ExecStart=-/bin/sh -c 'echo 1 > /proc/sys/net/ipv4/ip_nonlocal_bind'",
        "ExecStart=-/usr/sbin/ip -4 addr replace 203.0.113.20/32 dev eth0",
        "ExecStart=-/usr/sbin/ip -6 addr replace 2001:db8::20/128 dev eth0 nodad preferred_lft 0",
        "",
      ].join("\n"),
    );
    const fn = await shellFn("uninstall.sh", "remove_bound_addresses");
    const out = await bash(
      `set -Eeuo pipefail
       step(){ :; }; applied(){ :; }; run(){ echo "$@"; }
       ADDRESS_UNIT=${unit}
       ${fn}
       remove_bound_addresses
       ADDRESS_UNIT=${unit}.none
       remove_bound_addresses`,
    );
    assert.deepEqual(out.trim().split("\n"), [
      "ip addr del 203.0.113.20/32 dev eth0",
      "ip addr del 2001:db8::20/128 dev eth0",
      "systemctl disable --now deplo-addresses",
      `rm -f ${unit}`,
      "systemctl daemon-reload",
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
