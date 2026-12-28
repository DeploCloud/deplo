import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, rm } from "node:fs/promises";

import * as yaml from "js-yaml";

import { panelRoute, withPanelRoute } from "../../deploy/traefik-stack";
import { onPlainHttp } from "../../deploy/traefik-stack-test-helpers";
import {
  LIVE_STACK,
  adopt,
  bash,
  panelRouterFns,
  shellFn,
  updatedHost,
} from "./install-script-test-helpers";

test("the panel's router orders no certificate while the proxy waits on an interim port", async () => {
  const out = await bash(`set -euo pipefail
${await panelRouterFns()}
HTTPS_PORT=8443; panel_router deplo-panel deplo-cb00710b.deplo.site
HTTPS_PORT=443; panel_router deplo-panel deplo-cb00710b.deplo.site
`);
  const [waiting, live] = out.split("          deplo-panel:\n").slice(1);
  assert.match(waiting, /tls: \{\}/);
  assert.doesNotMatch(waiting, /certResolver/);
  assert.match(live, /certResolver: letsencrypt/);
});

test("an IP address and a generated host on a private one order no certificate", async () => {
  const orders = async (host: string) =>
    /certResolver/.test(
      await bash(`set -euo pipefail
HTTPS_PORT=443
${await panelRouterFns()}
panel_router deplo-panel ${host}
`),
    );
  for (const host of [
    "deplo-0a4d000a.deplo.site",
    "deplo-c0a80105.nip.io",
    "deplo-64400001.deplo.site",
    "deplo-7f000001.deplo.site",
    "100.102.78.26",
    "203.0.113.7",
  ])
    assert.equal(await orders(host), false, host);
  for (const host of [
    "deplo-cb00710b.deplo.site",
    "deplo-v6-2a01-4f8--1.deplo.site",
    "panel.acme.com",
    "deplo-0a4d000a.acme.com",
  ])
    assert.equal(await orders(host), true, host);
});

async function installedPanelConfig(vars: string): Promise<string> {
  const rendered = await bash(`set -euo pipefail
PANEL_HOST=deplo.example.com; FALLBACK_HOST=deplo-cb007109.deplo.site
HTTPS_PORT=443; TRAEFIK_CUSTOM_CERTS=""; TRAEFIK_DEFAULT_CERT_CONFIG=""
${vars}
${await panelRouterFns()}
${await shellFn("install.sh", "offline_router")}
${await shellFn("install.sh", "render_traefik_panel_config")}
render_traefik_panel_config
printf '%s\\n' "$TRAEFIK_PANEL_CONFIG"
`);
  return `services:
  traefik:
    image: traefik:v3.7
    container_name: deplo-traefik
    command:
      - --providers.file.directory=/deplo-dynamic
      - --providers.file.watch=true
      - --entrypoints.web.http.redirections.entrypoint.to=websecure
    configs:
      - source: deplo-panel
        target: /deplo-dynamic/deplo-panel.yml
        mode: 256
${rendered}networks:
  deplo:
    external: true
`;
}

const panelContent = (stack: string) =>
  (yaml.load(stack) as { configs: Record<string, { content: string }> })
    .configs["deplo-panel"].content;

type PanelFile = {
  http: {
    routers: Record<string, { rule: string; [k: string]: unknown }>;
    services: Record<string, unknown>;
  };
};

test("install.sh routes the agent link on both panel names, exactly as the panel rewrites it", async () => {
  for (const vars of [
    "",
    "HTTPS_PORT=8443",
    "PANEL_HOST=deplo-cb007109.deplo.site",
    "FALLBACK_OFF=true",
    "FALLBACK_HOST=deplo-0a4d000a.deplo.site",
    "PANEL_HOST=deplo-0a4d000a.deplo.site; FALLBACK_HOST=$PANEL_HOST",
    "PANEL_HOST=100.102.78.26",
  ]) {
    const stack = await installedPanelConfig(vars);
    const file = yaml.load(panelContent(stack)) as PanelFile;
    const route = panelRoute(stack);
    assert.ok(route, vars);
    const hosts = [route.domain, route.fallbackDomain].filter(Boolean);
    assert.deepEqual(
      Object.values(file.http.routers)
        .filter((r) => r.service === "deplo-link")
        .map((r) => r.rule),
      hosts.map((h) => `Host(\`${h}\`) && Path(\`/api/agent/link\`)`),
      vars,
    );
    assert.deepEqual(
      file.http.services["deplo-link"],
      { loadBalancer: { servers: [{ url: "http://deplo:3001" }] } },
      vars,
    );
    assert.equal(
      panelContent(withPanelRoute(stack, route)),
      panelContent(stack),
      `${vars || "a plain install"}: KEEP IN SYNC with withPanelRoute`,
    );
  }
});

test("an update keeps the address the panel moved itself to", async () => {
  const dir = await updatedHost();
  const out = await adopt(dir);
  await rm(dir, { recursive: true, force: true });
  assert.equal(out, "panel.acme.com\n");
});

// The address check of a run, on a machine at 192.168.1.209 the internet sees as 203.0.113.7.
async function checkedAddress(domain: string, vars = ""): Promise<string> {
  const script = await readFile("install.sh", "utf8");
  const from = script.indexOf("# An IPv4 is served on the proxy's own");
  const to = script.indexOf("# Out of the branch: the panel is served");
  assert.ok(from > 0 && to > from);
  const fns = ["is_real_domain", "is_ipv4", "ip_hex", "ip_label"];
  return bash(`set -euo pipefail
DEPLO_DOMAIN='${domain}'; DEPLO_SKIP_NET_CHECKS=1; TRAEFIK_TUNNEL_SERVICE=""
TARGET_IP=203.0.113.7; FALLBACK_HOST=deplo-cb007107.deplo.site; G_ARROW='->'
ok() { :; }; pf_warn() { echo "warned"; }; resolve_target() { printf %s "$1"; }
${vars}
${(await Promise.all(fns.map((n) => shellFn("install.sh", n)))).join("\n")}
${script.slice(from, to)}
echo "[$DEPLO_DOMAIN]"`);
}

// A panel on its NetBird address, 27 Dec 2026: every update put it back on a host nobody could reach.
test("an update keeps a panel that sits on an IP address", async () => {
  const dir = await updatedHost(
    LIVE_STACK.replace("panel.acme.com", "100.102.78.26"),
  );
  const out = await adopt(dir);
  await rm(dir, { recursive: true, force: true });
  assert.equal(out, "100.102.78.26\n");
  assert.equal(await checkedAddress("100.102.78.26"), "[100.102.78.26]\n");
});

test("an address no route can take still falls back to the generated host", async () => {
  for (const bad of ["999.1.1.1", "010.0.0.4", "2a01:4f8::1"])
    assert.equal(await checkedAddress(bad), "warned\n[]\n", bad);
});

test("an update moves a panel left on plain http to https", async () => {
  const dir = await updatedHost(onPlainHttp(LIVE_STACK));
  const out = await adopt(dir);
  await rm(dir, { recursive: true, force: true });
  assert.equal(out, "panel.acme.com\n");

  const rendered = await bash(`set -euo pipefail
HTTPS_PORT=443
${await panelRouterFns()}
panel_router deplo-panel panel.acme.com
`);
  assert.doesNotMatch(rendered, /- web\n/);
  assert.match(rendered, /certResolver: letsencrypt/);
});

// The backup address the proxy routes, through an update on a machine at 10.0.0.3 that the internet sees as
// 203.0.113.7 (#234). Prints the backup address the update renders, and whether it stays off.
async function updatedFallback(stack: string, vars = ""): Promise<string> {
  const dir = await updatedHost(stack);
  try {
    return await bash(`set -euo pipefail
MODE=update; FAMILY_FLAG=""; ENV_FILE=${dir}/.env; TRAEFIK_COMPOSE=${dir}/docker-compose.yml
V4_LOCAL=10.0.0.3; PUBLIC_IP=203.0.113.7; HOST_V6=""
FALLBACK_HOST=deplo-cb007107.deplo.site; FALLBACK_OFF=false
${vars}
${await shellFn("install.sh", "ip_hex")}
${await shellFn("install.sh", "ip_label")}
${await shellFn("install.sh", "is_generated_host")}
${await shellFn("install.sh", "live_panel_route")}
${await shellFn("install.sh", "live_panel_fallback")}
${await shellFn("install.sh", "is_private_ip")}
${await shellFn("install.sh", "private_generated_host")}
${await shellFn("install.sh", "names_this_machine")}
${await shellFn("install.sh", "maybe_public_address")}
${await shellFn("install.sh", "adopt_live_fallback")}
adopt_live_fallback
echo "$FALLBACK_HOST $FALLBACK_OFF"
`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const withFallback = (host: string) =>
  LIVE_STACK.replace("deplo-cb00710b.deplo.site", host);
const withoutFallback = (stack = LIVE_STACK) =>
  stack.replace(/ {10}deplo-panel-fallback:\n(?: {12,}.*\n)+/, "");

test("an update keeps the backup address the proxy routes, on this machine's own address or the public one", async () => {
  assert.equal(
    await updatedFallback(withFallback("deplo-0a000003.deplo.site")),
    "deplo-0a000003.deplo.site false\n",
    "the machine's own address is not traded for the public one",
  );
  assert.equal(
    await updatedFallback(withFallback("deplo-cb007107.deplo.site")),
    "deplo-cb007107.deplo.site false\n",
  );
});

test("an update leaves a backup address that was turned off, off", async () => {
  assert.equal(
    await updatedFallback(withoutFallback()),
    "deplo-cb007107.deplo.site true\n",
  );
  const stack = await installedPanelConfig("FALLBACK_OFF=true");
  const file = yaml.load(panelContent(stack)) as PanelFile;
  assert.deepEqual(
    Object.keys(file.http.routers).filter((r) => r.startsWith("deplo-panel")),
    ["deplo-panel", "deplo-panel-link"],
  );
  assert.equal(panelRoute(stack)?.fallbackDomain ?? null, null);
});

test("a panel served on its generated host keeps that host through an update", async () => {
  assert.equal(
    await updatedFallback(
      withoutFallback(
        LIVE_STACK.replace("panel.acme.com", "deplo-0a000003.deplo.site"),
      ),
    ),
    "deplo-0a000003.deplo.site false\n",
  );
});

test("an update that cannot look up the public address keeps a backup address on one", async () => {
  const offline = "PUBLIC_IP=''; FALLBACK_HOST=deplo-0a000003.deplo.site";
  assert.equal(
    await updatedFallback(withFallback("deplo-cb007107.deplo.site"), offline),
    "deplo-cb007107.deplo.site false\n",
  );
  assert.equal(
    await updatedFallback(withFallback("deplo-0a000009.deplo.site"), offline),
    "deplo-0a000003.deplo.site false\n",
    "a private address this machine left is named again",
  );
});

test("the backup address is named again only when it no longer names this machine, or the kind of address moves", async () => {
  assert.equal(
    await updatedFallback(LIVE_STACK),
    "deplo-cb007107.deplo.site false\n",
    "203.0.113.11 is no address of this machine any more",
  );
  assert.equal(
    await updatedFallback(
      withFallback("deplo-0a000003.deplo.site"),
      `FAMILY_FLAG=ipv6; printf 'DEPLO_IP_FAMILY=ipv4\n' >> "$ENV_FILE"`,
    ),
    "deplo-cb007107.deplo.site false\n",
    "--ipv6 on an IPv4 install moves it",
  );
  assert.equal(
    await updatedFallback(
      withFallback("deplo-0a000003.deplo.site"),
      "MODE=install",
    ),
    "deplo-cb007107.deplo.site false\n",
    "a first install names it",
  );
});

test("a re-run recreates the proxy when its panel config changed, and only then", async () => {
  const dir = await updatedHost();
  try {
    const up = async (body: string) =>
      bash(`exec 9>&1
TRAEFIK_COMPOSE=${dir}/docker-compose.yml ENV_FILE=${dir}/.env
docker() { echo "docker $*"; }
reconnect_proxy_networks() { :; }
${await shellFn("install.sh", "traefik_configs")}
${await shellFn("install.sh", "traefik_up")}
before="$(traefik_configs)"
${body}`);
    const recreate = /up -d --force-recreate/;
    assert.match(
      await up(`traefik_configs`),
      /^configs:\n[\s\S]*Host\(`panel\.acme\.com`\)/,
    );
    assert.doesNotMatch(await up(`traefik_up "$before"`), recreate);
    assert.doesNotMatch(await up(`traefik_up ""`), recreate, "a first install");
    assert.match(
      await up(
        `sed -i 's/panel.acme.com/new.acme.com/' "$TRAEFIK_COMPOSE"; traefik_up "$before"`,
      ),
      recreate,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the certificate contact Deplo made up follows the panel to its new host", async () => {
  const contact = async (email: string, domain = "") => {
    const dir = await updatedHost(LIVE_STACK.replace("ops@acme.com", email));
    try {
      return await bash(`TRAEFIK_COMPOSE=${dir}/docker-compose.yml ENV_FILE=${dir}/.env
sed -i 's/^DEPLO_DOMAIN=.*/DEPLO_DOMAIN=${domain}/' "$ENV_FILE"
${await shellFn("install.sh", "live_acme_email")}
${await shellFn("install.sh", "live_panel_route")}
${await shellFn("install.sh", "live_panel_fallback")}
${await shellFn("install.sh", "live_acme_contact")}
echo "[$(live_acme_contact)]"`);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
  assert.equal(await contact("ops@acme.com"), "[ops@acme.com]\n");
  assert.equal(await contact("admin@panel.acme.com"), "[]\n");
  assert.equal(await contact("admin@deplo-cb00710b.deplo.site"), "[]\n");
  assert.equal(await contact("admin@old.example", "old.example"), "[]\n");
});
