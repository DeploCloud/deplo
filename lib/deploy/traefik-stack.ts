import {
  Document,
  isMap,
  isScalar,
  isSeq,
  parse,
  parseDocument,
  type YAMLMap,
} from "yaml";

import { LINK_PATH, LINK_PORT } from "../infra/agent-link/protocol";
import { servesOwnCertificate } from "./domains";
import { HOST_GATEWAY_ENTRY, throughHostGateway } from "./host-gateway";
import {
  CERT_CONFIG,
  PANEL_CONFIG,
  TRAEFIK_CONTAINER,
  certResolver,
  dropFileProvider,
  dropOurConfig,
  dump,
  listOf,
  mountDeploConfig,
  parseCompose,
  scalar,
  setList,
  traefikService,
  type Stack,
} from "./traefik-compose";
import { userError } from "../i18n/user-error";

export { TRAEFIK_CONTAINER };

/** Every server's Traefik: install scripts write it, and a stack behind it, on its line or an earlier one of Deplo's, is moved up when its server links. */
export const TRAEFIK_IMAGE = "traefik:v3.8.3";

/** Release lines earlier versions of Deplo installed: a stack on one was never picked by hand. */
const EARLIER_LINES = ["v3.7"];

const TRAEFIK_TAG = /^traefik:(v\d+\.\d+)(?:\.(\d+))?$/;

/** The stack on TRAEFIK_IMAGE, or null when it already is or runs a release line someone picked by hand. */
export function withTraefikImage(currentYaml: string): string | null {
  const doc = parseCompose(currentYaml);
  const service = traefikService(doc);
  const image = service.get("image", true);
  if (!isScalar(image)) return null;
  const pin = TRAEFIK_IMAGE.match(TRAEFIK_TAG)!;
  const m = String(image.value).match(TRAEFIK_TAG);
  if (!m) return null;
  if (m[1] === pin[1]) {
    if (m[2] !== undefined && Number(m[2]) >= Number(pin[2])) return null;
  } else if (!EARLIER_LINES.includes(m[1])) return null;
  image.value = TRAEFIK_IMAGE;
  withRedirectFallback(doc, service);
  return dump(doc);
}

const RESOLVER = /^--certificatesresolvers\.([^.=]+)\.acme\./;

/**
 * Every resolver of the stack orders ECDSA P-256 keys, unless one already names its key type: a new connection
 * signed with Traefik's default RSA-4096 key cost 11.6 ms of a one-core server (c38), P-256 0.04 ms. Null when
 * nothing changes; certificates already issued change at their renewal.
 */
export function withEcdsaKeys(currentYaml: string): string | null {
  const doc = parseCompose(currentYaml);
  const service = traefikService(doc);
  const command = listOf(service.get("command", true));
  const resolvers = new Set(
    command.flatMap((c) => c.match(RESOLVER)?.slice(1, 2) ?? []),
  );
  const missing = [...resolvers].filter(
    (r) =>
      !command.some((c) =>
        c.startsWith(`--certificatesresolvers.${r}.acme.keytype=`),
      ),
  );
  if (missing.length === 0) return null;
  setList(doc, service, "command", [
    ...command,
    ...missing.map((r) => `--certificatesresolvers.${r}.acme.keytype=EC256`),
  ]);
  return dump(doc);
}

// A 301 is remembered by the browser: one seen while an app served over plain HTTP was down kept it on https for good.
/** The stack whose redirect to https is temporary, or null when it has none or already says which it is. */
export function withTemporaryRedirect(currentYaml: string): string | null {
  const doc = parseCompose(currentYaml);
  const service = traefikService(doc);
  const command = listOf(service.get("command", true));
  const prefix = redirectionPrefix(command);
  if (!prefix || command.some((c) => c.startsWith(`${prefix}.permanent=`)))
    return null;
  setList(doc, service, "command", [...command, `${prefix}.permanent=false`]);
  return dump(doc);
}

export function stackCertResolver(currentYaml: string): string | null {
  let command: string[];
  try {
    command = listOf(
      traefikService(parseCompose(currentYaml)).get("command", true),
    );
  } catch {
    return null;
  }
  if (!command.some((c) => c.startsWith("--certificatesresolvers.")))
    return null;
  return certResolver(command);
}

export type CustomCertificate = { certPem: string; keyPem: string };

const CERT_FILE = "deplo-certificates.yml";
const PANEL_FILE = "deplo-panel.yml";
export function traefikCertificates(currentYaml: string): CustomCertificate[] {
  let text: unknown;
  try {
    text = parseCompose(currentYaml).getIn(["configs", CERT_CONFIG, "content"]);
  } catch {
    return [];
  }
  if (typeof text !== "string") return [];
  let parsed: unknown;
  try {
    parsed = parse(text);
  } catch {
    return [];
  }
  const list = (parsed as { tls?: { certificates?: unknown } } | null)?.tls
    ?.certificates;
  if (!Array.isArray(list)) return [];
  return list
    .map((entry) => {
      const e = (entry ?? {}) as { certFile?: unknown; keyFile?: unknown };
      return {
        certPem: typeof e.certFile === "string" ? e.certFile : "",
        keyPem: typeof e.keyFile === "string" ? e.keyFile : "",
      };
    })
    .filter((c) => c.certPem && c.keyPem);
}

// ponytail: the KEY sits in the host's compose file in cleartext, so the exposure
// is "whoever can read it", i.e. root. Closing it needs an agent RPC that writes a
// secret file, at which point the stack would carry a path instead of a PEM.
export function withTraefikCertificates(
  currentYaml: string,
  certificates: CustomCertificate[],
): string {
  const doc = parseCompose(currentYaml);
  const service = traefikService(doc);
  withRedirectFallback(doc, service);

  const currentContent = doc.getIn(["configs", CERT_CONFIG, "content"]);

  dropOurConfig(doc, service, CERT_CONFIG);

  if (certificates.length === 0) {
    dropFileProvider(doc, service, CERT_CONFIG);
    return dump(doc);
  }

  mountDeploConfig(
    doc,
    service,
    CERT_CONFIG,
    CERT_FILE,
    "certificate",
    certificateFile(currentContent, certificates),
  );
  return dump(doc);
}

function certificateFile(
  current: unknown,
  certificates: CustomCertificate[],
): string {
  const entries = certificates.map((c) => ({
    certFile: c.certPem,
    keyFile: c.keyPem,
  }));
  const write = (doc: Document) => {
    doc.setIn(["tls", "certificates"], doc.createNode(entries));
    return doc.toString({ lineWidth: 0 });
  };
  if (typeof current === "string") {
    const parsed = parseDocument(current);
    if (parsed.errors.length === 0 && isMap(parsed.contents)) {
      try {
        return write(parsed);
      } catch {}
    }
  }
  return write(new Document({}));
}

const PANEL_ROUTER = "deplo-panel";

const PANEL_FALLBACK_ROUTER = "deplo-panel-fallback";

export type PanelRoute = {
  domain: string;
  fallbackDomain: string | null;
  certResolver: string | null;
  target: string;
};

const PANEL_PRIORITY = 2;

// Servers link in on the panel's own names only: a bare Path() would take the path from every app (ADR-0040).
const LINK_SERVICE = "deplo-link";
const LINK_PRIORITY = 3;
const linkRouterOf = (router: string) => `${router}-link`;

const REDIRECT_PRIORITY = 1;

// A stopped app takes its own router down with it, and Traefik answers 404 for an
// address it no longer knows. This one is left under every route to say so instead.
const OFFLINE_ROUTER = "deplo-offline";
const OFFLINE_PATH = "/api/offline";
const OFFLINE_PRIORITY = 1;

export const DEFAULT_PANEL_TARGET = "http://deplo:3000";

// https is only ever read: a version before 1.0 could leave the panel on plain http.
export function panelRoute(
  currentYaml: string,
): (PanelRoute & { https: boolean }) | null {
  let content: unknown;
  try {
    content = parseCompose(currentYaml).getIn([
      "configs",
      PANEL_CONFIG,
      "content",
    ]);
  } catch {
    return null;
  }
  if (typeof content !== "string") return null;
  let parsed: unknown;
  try {
    parsed = parse(content);
  } catch {
    return null;
  }
  const http = (
    parsed as {
      http?: {
        routers?: Record<string, unknown>;
        services?: Record<string, unknown>;
      };
    } | null
  )?.http;
  const router = http?.routers?.[PANEL_ROUTER] as
    { rule?: unknown; tls?: { certResolver?: unknown } } | undefined;
  const target = (
    http?.services?.[PANEL_ROUTER] as
      { loadBalancer?: { servers?: { url?: unknown }[] } } | undefined
  )?.loadBalancer?.servers?.[0]?.url;
  if (!router || typeof target !== "string" || !target) return null;

  const domain = ruleHost(router.rule);
  if (!domain) return null;
  const fallback = http?.routers?.[PANEL_FALLBACK_ROUTER] as
    { rule?: unknown; tls?: { certResolver?: unknown } } | undefined;
  // A panel on its own certificate names no resolver, but its backup address may still order one.
  const resolver =
    router.tls?.certResolver ??
    (servesOwnCertificate(domain) ? fallback?.tls?.certResolver : null);
  return {
    domain,
    fallbackDomain: ruleHost(fallback?.rule),
    https: router.tls !== undefined && router.tls !== null,
    certResolver: typeof resolver === "string" && resolver ? resolver : null,
    target,
  };
}

function ruleHost(rule: unknown): string | null {
  if (typeof rule !== "string") return null;
  return rule.match(/^Host\(`([^`]+)`\)$/)?.[1] ?? null;
}

export function withPanelRoute(
  currentYaml: string,
  route: PanelRoute | null,
): string {
  const doc = parseCompose(currentYaml);
  const service = traefikService(doc);
  withRedirectFallback(doc, service);

  const currentContent = doc.getIn(["configs", PANEL_CONFIG, "content"]);
  dropOurConfig(doc, service, PANEL_CONFIG);

  if (!route) {
    dropFileProvider(doc, service, PANEL_CONFIG);
    setHostGateway(doc, service, false);
    return dump(doc);
  }

  const domain = assertRoutableHost(route.domain, "deploy.panel.domainMissing");
  const fallbackDomain = route.fallbackDomain
    ? assertRoutableHost(route.fallbackDomain, "deploy.panel.backupEmpty")
    : null;
  const target = route.target.trim();
  if (!target) throw userError("deploy.panel.noTarget");

  mountDeploConfig(
    doc,
    service,
    PANEL_CONFIG,
    PANEL_FILE,
    "panelRoute",
    panelFile(
      currentContent,
      { ...route, domain, fallbackDomain, target },
      !redirectsToHttps(listOf(service.get("command", true))),
    ),
  );
  setHostGateway(doc, service, throughHostGateway(target));
  return dump(doc);
}

// The proxy reaches a process on the host by this name, so it only gets the name while the panel runs there.
function setHostGateway(doc: Stack, service: YAMLMap, on: boolean): void {
  const hosts = service.get("extra_hosts", true);
  const rest = (isSeq(hosts) ? hosts.items.map(scalar) : []).filter(
    (h) => h !== HOST_GATEWAY_ENTRY,
  );
  if (on) rest.push(HOST_GATEWAY_ENTRY);
  if (rest.length === 0) service.delete("extra_hosts");
  else service.set("extra_hosts", doc.createNode(rest));
}

/** The panel's own route file as a proxy's compose carries it; null when it carries none. */
export function panelRouteFile(currentYaml: string): string | null {
  try {
    const content = parseCompose(currentYaml).getIn([
      "configs",
      PANEL_CONFIG,
      "content",
    ]);
    return typeof content === "string" ? content : null;
  } catch {
    return null;
  }
}

const redirectsToHttps = (command: string[]) =>
  command.some((c) =>
    /^--entrypoints\.[^.]+\.http\.redirections\.entrypoint\.to=/.test(c),
  );

const HTTPS_MIDDLEWARE = "deplo-panel-https";
const httpRouterOf = (router: string) => `${router}-http`;

// httpRedirect: the proxy does not send :80 to :443 itself, so the panel's own names are sent there here.
function panelFile(
  current: unknown,
  route: PanelRoute,
  httpRedirect = false,
): string {
  const router = (host: string) => ({
    rule: `Host(\`${host}\`)`,
    entryPoints: ["websecure"],
    service: PANEL_ROUTER,
    priority: PANEL_PRIORITY,
    tls:
      route.certResolver && !servesOwnCertificate(host)
        ? { certResolver: route.certResolver }
        : {},
  });
  const linkRouter = (host: string) => ({
    ...router(host),
    rule: `Host(\`${host}\`) && Path(\`${LINK_PATH}\`)`,
    service: LINK_SERVICE,
    priority: LINK_PRIORITY,
  });
  const write = (doc: Document) => {
    const routers = ["http", "routers"];
    doc.setIn([...routers, PANEL_ROUTER], doc.createNode(router(route.domain)));
    placeAfter(doc, routers, PANEL_ROUTER, {
      [linkRouterOf(PANEL_ROUTER)]: linkRouter(route.domain),
    });
    const last = linkRouterOf(PANEL_ROUTER);
    if (route.fallbackDomain && route.fallbackDomain !== route.domain) {
      placeAfter(doc, routers, last, {
        [PANEL_FALLBACK_ROUTER]: router(route.fallbackDomain),
        [linkRouterOf(PANEL_FALLBACK_ROUTER)]: linkRouter(route.fallbackDomain),
      });
    } else {
      doc.deleteIn([...routers, PANEL_FALLBACK_ROUTER]);
      doc.deleteIn([...routers, linkRouterOf(PANEL_FALLBACK_ROUTER)]);
    }
    // Only on websecure: :80 already redirects everything there, and a second router
    // at the redirect's own priority would be a coin flip between the two.
    doc.setIn(
      ["http", "routers", OFFLINE_ROUTER],
      doc.createNode({
        rule: "HostRegexp(`^.+$`)",
        entryPoints: ["websecure"],
        service: PANEL_ROUTER,
        priority: OFFLINE_PRIORITY,
        middlewares: [OFFLINE_ROUTER],
        tls: {},
      }),
    );
    doc.setIn(
      ["http", "middlewares", OFFLINE_ROUTER],
      doc.createNode({ replacePath: { path: OFFLINE_PATH } }),
    );
    const hosts: [string, string][] = [[PANEL_ROUTER, route.domain]];
    if (route.fallbackDomain && route.fallbackDomain !== route.domain)
      hosts.push([PANEL_FALLBACK_ROUTER, route.fallbackDomain]);
    for (const n of [PANEL_ROUTER, PANEL_FALLBACK_ROUTER])
      doc.deleteIn([...routers, httpRouterOf(n)]);
    doc.deleteIn(["http", "middlewares", HTTPS_MIDDLEWARE]);
    if (httpRedirect) {
      for (const [n, host] of hosts)
        doc.setIn(
          [...routers, httpRouterOf(n)],
          doc.createNode({
            rule: `Host(\`${host}\`)`,
            entryPoints: ["web"],
            service: PANEL_ROUTER,
            priority: PANEL_PRIORITY,
            middlewares: [HTTPS_MIDDLEWARE],
          }),
        );
      doc.setIn(
        ["http", "middlewares", HTTPS_MIDDLEWARE],
        doc.createNode({
          redirectScheme: { scheme: "https", permanent: true },
        }),
      );
    }
    doc.setIn(
      ["http", "services", PANEL_ROUTER],
      doc.createNode({
        loadBalancer: {
          servers: [{ url: route.target }],
          passHostHeader: true,
        },
      }),
    );
    placeAfter(doc, ["http", "services"], PANEL_ROUTER, {
      [LINK_SERVICE]: {
        loadBalancer: { servers: [{ url: linkTarget(route.target) }] },
      },
    });
    return doc.toString({ lineWidth: 0 });
  };
  if (typeof current === "string") {
    const parsed = parseDocument(current);
    if (parsed.errors.length === 0 && isMap(parsed.contents)) {
      try {
        return write(parsed);
      } catch {}
    }
  }
  return write(new Document({}));
}

// Sets each entry, a missing one right after the one before it, so the panel writes the file install.sh does.
function placeAfter(
  doc: Document,
  path: string[],
  after: string,
  entries: Record<string, unknown>,
): void {
  let prev = after;
  for (const [key, value] of Object.entries(entries)) {
    const map = doc.getIn(path, true);
    if (!isMap(map) || map.has(key)) {
      doc.setIn([...path, key], doc.createNode(value));
    } else {
      const at = map.items.findIndex(
        (p) => (isScalar(p.key) ? p.key.value : p.key) === prev,
      );
      map.items.splice(
        at < 0 ? map.items.length : at + 1,
        0,
        doc.createPair(key, value),
      );
    }
    prev = key;
  }
}

// The link listener runs in the panel's own process, so it sits beside wherever the panel is reached.
export function linkTarget(panelTarget: string): string {
  try {
    const url = new URL(panelTarget);
    url.port = String(LINK_PORT);
    return url.origin;
  } catch {
    return `http://deplo:${LINK_PORT}`;
  }
}

function redirectionPrefix(command: string[]): string | null {
  const redirection = command.find((c) =>
    /^--entrypoints\.[^.]+\.http\.redirections\.entrypoint\.to=/.test(c),
  );
  return redirection ? redirection.slice(0, redirection.indexOf(".to=")) : null;
}

function withRedirectFallback(doc: Stack, service: YAMLMap): void {
  const command = listOf(service.get("command", true));
  const prefix = redirectionPrefix(command);
  if (!prefix) return;
  const priorityFlag = `${prefix}.priority=`;
  if (command.some((c) => c.startsWith(priorityFlag))) return;
  setList(doc, service, "command", [
    ...command,
    `${priorityFlag}${REDIRECT_PRIORITY}`,
  ]);
}

function assertRoutableHost(
  raw: string,
  missing: "deploy.panel.domainMissing" | "deploy.panel.backupEmpty",
): string {
  const domain = raw.trim().toLowerCase();
  if (!domain) throw userError(missing);
  if (!/^[a-z0-9.-]+$/.test(domain))
    throw userError("deploy.panel.invalidHostname", { host: raw.trim() });
  return domain;
}
