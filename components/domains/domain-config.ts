import { useTranslations } from "next-intl";
import { wwwCounterpart, type WwwRedirect } from "@/lib/domains/www-redirect";
import type {
  CertProvider,
  DomainEntrypoint,
  DomainStatus,
} from "@/lib/types/domain";

export const ENTRYPOINTS: { value: DomainEntrypoint; label: string }[] = [
  { value: "websecure", label: "HTTPS - websecure (:443)" },
  { value: "web", label: "HTTP - web (:80)" },
];

// Labels live in domains.config.certProviders.
export const CERT_PROVIDERS: CertProvider[] = [
  "none",
  "letsencrypt",
  "cloudflare",
  "custom",
];

type ConfigError =
  | "selectContainer"
  | "portRequired"
  | "portRange"
  | "pathSlash"
  | "pathBacktick";

type DomainWords = ReturnType<typeof useTranslations<"domains">>;

export interface DomainConfigState {
  port: string;
  manualEntrypoint: boolean;
  entrypoint: DomainEntrypoint;
  certProvider: CertProvider;
  middlewares: string;
  securityHeaders: boolean;
  corsOrigins: string;
  path: string;
  stripPath: boolean;
  service: string;
  proxied: boolean;
  www: WwwRedirect;
}

export function initialDomainConfig(
  domain?: {
    port?: number | null;
    entrypoint?: DomainEntrypoint;
    certProvider?: CertProvider;
    status?: DomainStatus;
    middlewares?: string[];
    securityHeaders?: boolean;
    corsOrigins?: string[];
    pathPrefix?: string;
    stripPrefix?: boolean;
    service?: string;
    proxied?: boolean;
    tunnel?: boolean;
  },
  defaultPort?: number,
  www: WwwRedirect = "none",
): DomainConfigState {
  return {
    port:
      domain?.port != null
        ? String(domain.port)
        : defaultPort != null
          ? String(defaultPort)
          : "",
    manualEntrypoint: domain?.entrypoint != null,
    entrypoint: domain?.entrypoint ?? "websecure",
    certProvider: domain ? (domain.certProvider ?? "letsencrypt") : "none",
    middlewares: (domain?.middlewares ?? []).join(", "),
    securityHeaders: domain ? domain.securityHeaders === true : true,
    corsOrigins: (domain?.corsOrigins ?? []).join(", "),
    path: domain?.pathPrefix ?? "",
    stripPath: Boolean(domain?.stripPrefix),
    service: domain?.service ?? "",
    // A tunnel is proxied by itself; this is the proxy the record keeps once it leaves one.
    proxied: Boolean(domain?.proxied && !domain.tunnel),
    www,
  };
}

function parseMiddlewares(text: string): string[] {
  return text
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
}

export function resolveDomainConfig(
  state: DomainConfigState,
  isCompose: boolean,
  hostname?: string,
):
  | {
      ok: true;
      port: number | null;
      entrypoint: DomainEntrypoint | null;
      certProvider: CertProvider;
      middlewares: string[];
      securityHeaders: boolean;
      corsOrigins: string[];
      pathPrefix: string;
      stripPrefix: boolean;
      service: string;
      proxied: boolean;
      www: WwwRedirect;
    }
  | { ok: false; error: ConfigError } {
  const service = state.service.trim();
  if (isCompose && !service) {
    return { ok: false, error: "selectContainer" };
  }
  const rawPort = state.port.trim();
  if (isCompose && !rawPort) {
    return { ok: false, error: "portRequired" };
  }
  const port = rawPort ? Number(rawPort) : null;
  if (rawPort && (!Number.isInteger(port) || port! < 1 || port! > 65535)) {
    return { ok: false, error: "portRange" };
  }
  const path = state.path.trim();
  if (path && !path.startsWith("/")) {
    return { ok: false, error: "pathSlash" };
  }
  if (path.includes("`")) {
    return { ok: false, error: "pathBacktick" };
  }
  const manual = state.manualEntrypoint && state.certProvider !== "none";
  return {
    ok: true,
    port,
    entrypoint: manual ? state.entrypoint : null,
    certProvider: state.certProvider,
    middlewares: parseMiddlewares(state.middlewares),
    securityHeaders: state.securityHeaders,
    corsOrigins: parseMiddlewares(state.corsOrigins),
    pathPrefix: path,
    stripPrefix: path ? state.stripPath : false,
    service,
    proxied: state.proxied,
    www:
      hostname !== undefined && wwwCounterpart(hostname) == null
        ? "none"
        : state.www,
  };
}

export function advancedSummary(
  state: DomainConfigState,
  t: DomainWords,
  hostname?: string,
): string {
  const parts: string[] = [];
  if (state.www !== "none") {
    const host = wwwCounterpart(hostname ?? "");
    parts.push(
      state.www === "toThis"
        ? host
          ? t("config.summary.wwwHere", { host })
          : t("config.summary.wwwHereBare")
        : host
          ? t("config.summary.wwwThere", { host })
          : t("config.summary.wwwThereBare"),
    );
  }
  if (state.proxied) parts.push(t("config.summary.proxied"));
  if (state.manualEntrypoint && state.certProvider !== "none")
    parts.push(
      t("config.summary.entrypoint", { entrypoint: state.entrypoint }),
    );
  if (!state.securityHeaders)
    parts.push(t("config.summary.securityHeadersOff"));
  const origins = parseMiddlewares(state.corsOrigins).length;
  if (origins) parts.push(t("config.summary.origins", { count: origins }));
  const path = state.path.trim();
  if (path)
    parts.push(
      state.stripPath ? t("config.summary.pathStripped", { path }) : path,
    );
  const count = parseMiddlewares(state.middlewares).length;
  if (count) parts.push(t("middlewareCount", { count }));
  return parts.join(" · ");
}
