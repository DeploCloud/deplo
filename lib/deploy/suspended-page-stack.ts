import { isMap } from "yaml";

import { OFFLINE_PAGE_HEADER } from "./cloudflare";
import { domainTlsConfig } from "./domains";
import { defaultLogging } from "./resources";
import { composeLiteral, hash6, normalizeRulePath } from "./routing";
import { dump, parseCompose } from "./traefik-compose";
import { userError } from "../i18n/user-error";
import type { CertProvider, DomainEntrypoint } from "../types/domain";

// KEEP IN SYNC with NAMED_CONTAINERS in scripts/install/uninstall/uninstall.sh.
export const SUSPENDED_PAGE_SERVICE = "deplo-suspended";
// The smallest official image that answers a 503 with a body without a script.
export const SUSPENDED_PAGE_IMAGE = "nginx:1.30.9-alpine-slim";
const PLATFORM_NETWORK = "deplo";
const PAGE_ENV = "DEPLO_PAGE_CONF";
// Above every app router, its path routers included (routing.ts PATH_PRIORITY_BASE).
const PRIORITY = 2_000_000;

export type SuspendedHost = {
  name: string;
  certProvider?: CertProvider;
  entrypoint?: DomainEntrypoint;
  tunnel?: boolean;
  pathPrefix?: string;
  // Paths under it that an active App of the same domain still serves.
  except?: string[];
};

export function hasSuspendedPage(currentYaml: string): boolean {
  try {
    return parseCompose(currentYaml).hasIn([
      "services",
      SUSPENDED_PAGE_SERVICE,
    ]);
  } catch {
    return false;
  }
}

/**
 * The stack with the container that answers `html` for exactly `hosts`, or without it when there are none.
 * Its routers are its own labels, so a change reaches only this container: the proxy is not restarted.
 */
export function withSuspendedPage(
  currentYaml: string,
  hosts: SuspendedHost[],
  html: string,
): string {
  const doc = parseCompose(currentYaml);
  const services = doc.get("services", true);
  if (!isMap(services)) throw userError("deploy.proxy.noServices");
  const labels = routerLabels(hosts);
  if (labels.length === 0) {
    services.delete(SUSPENDED_PAGE_SERVICE);
    return dump(doc);
  }
  services.set(
    SUSPENDED_PAGE_SERVICE,
    doc.createNode({
      image: SUSPENDED_PAGE_IMAGE,
      container_name: SUSPENDED_PAGE_SERVICE,
      restart: "unless-stopped",
      logging: defaultLogging(),
      command: [
        "sh",
        "-c",
        // One worker: the image's own nginx.conf sets it, so `-g` cannot.
        `sed -i 's/^worker_processes .*/worker_processes 1;/' /etc/nginx/nginx.conf && printf '%s' "$$${PAGE_ENV}" > /etc/nginx/conf.d/default.conf && nginx -t && exec nginx -g 'daemon off;'`,
      ],
      environment: [`${PAGE_ENV}=${nginxConf(html)}`],
      labels,
      networks: [PLATFORM_NETWORK],
    }),
  );
  const networks = doc.get("networks", true);
  if (!isMap(networks) || !networks.has(PLATFORM_NETWORK))
    doc.setIn(
      ["networks", PLATFORM_NETWORK],
      doc.createNode({ external: true }),
    );
  return dump(doc);
}

const prefixRule = (path: string) => `PathPrefix(\`${composeLiteral(path)}\`)`;

// Each address on the entrypoint and certificate its own App's router uses.
function routerLabels(hosts: SuspendedHost[]): string[] {
  const groups = new Map<
    string,
    {
      tls: ReturnType<typeof domainTlsConfig>;
      names: Set<string>;
      path: string;
      paths: string;
    }
  >();
  for (const h of hosts) {
    const name = h.name.trim().toLowerCase();
    if (!/^[a-z0-9.-]+$/.test(name)) continue;
    const tls = domainTlsConfig({ ...h, name });
    const path = normalizeRulePath(h.pathPrefix);
    const paths = [
      ...(path ? [prefixRule(path)] : []),
      ...[...new Set(h.except)].sort().map((p) => `!${prefixRule(p)}`),
    ].join(" && ");
    const key = [
      SUSPENDED_PAGE_SERVICE,
      tls.entrypoint,
      ...(tls.tls ? [tls.certResolver || "owncert"] : []),
      ...(paths ? ["path", hash6(paths)] : []),
    ]
      .join("-")
      .replace(/[^a-z0-9-]+/gi, "-")
      .toLowerCase();
    const group = groups.get(key) ?? { tls, names: new Set(), path, paths };
    group.names.add(name);
    groups.set(key, group);
  }
  if (groups.size === 0) return [];
  const labels = [
    "traefik.enable=true",
    `traefik.docker.network=${PLATFORM_NETWORK}`,
    `traefik.http.services.${SUSPENDED_PAGE_SERVICE}.loadbalancer.server.port=80`,
  ];
  for (const [key, { tls, names, path, paths }] of [...groups].sort(
    ([a], [b]) => a.localeCompare(b),
  )) {
    const at = `traefik.http.routers.${key}`;
    const hostRule = [...names]
      .sort()
      .map((n) => `Host(\`${n}\`)`)
      .join(" || ");
    labels.push(
      `${at}.rule=${paths ? `(${hostRule}) && ${paths}` : hostRule}`,
      `${at}.entrypoints=${tls.entrypoint}`,
      ...(tls.tls ? [`${at}.tls=true`] : []),
      ...(tls.certResolver
        ? [`${at}.tls.certresolver=${tls.certResolver}`]
        : []),
      `${at}.priority=${PRIORITY + path.length}`,
      `${at}.service=${SUSPENDED_PAGE_SERVICE}`,
    );
  }
  return labels;
}

// The headers app/api/offline sends with the same page; nginx reads `$` as a variable, so none is left.
export function nginxConf(html: string): string {
  const body = html
    .replace(/\s*\n\s*/g, " ")
    .replace(/\$/g, "&#36;")
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'");
  return [
    "server { listen 80 default_server; server_tokens off; access_log off;",
    "location / { types { } default_type text/html; charset utf-8;",
    'add_header Cache-Control "no-store" always;',
    'add_header X-Robots-Tag "noindex, nofollow" always;',
    "add_header Retry-After 30 always;",
    `add_header ${OFFLINE_PAGE_HEADER} 1 always;`,
    `return 503 '${body}'; } }`,
  ].join(" ");
}
