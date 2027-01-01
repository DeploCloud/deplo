import { composeRoutePort } from "../../deploy/compose-lint/routing";
import type { CertProvider, DomainEntrypoint } from "../../types/domain";
import type { SourceDomain, SourceDomainRules } from "../model";

import type { Mapped } from "./source-platform";
import { reportText } from "../report-text";

const THROWAWAY_HOST_RE =
  /(^|\.)(traefik\.me|sslip\.io|nip\.io|deplo\.site|localhost)$/i;

export function isThrowawayHost(host: string): boolean {
  return THROWAWAY_HOST_RE.test(host.trim().toLowerCase());
}

export interface MappedDomain {
  host: string;
  port: number | null;
  pathPrefix: string;
  stripPrefix: boolean;
  certProvider: CertProvider;
  entrypoint: DomainEntrypoint;
  service: string | null;
  generated: boolean;
  primary: boolean;
  // Another Deplo's own rules for this domain, landed as they are.
  rules?: SourceDomainRules;
}

// The source's own primary when it is a host this side can claim; a minted one never is.
export function pickPrimaryDomain(
  domains: MappedDomain[],
): MappedDomain | null {
  return (
    domains.find((d) => d.primary && !d.generated) ??
    domains.find((d) => !d.generated) ??
    domains[0] ??
    null
  );
}

export function mapDomains(
  domains: SourceDomain[] | null | undefined,
  opts: {
    isCompose: boolean;
    fallbackPort?: number | null;
    compose?: string | null;
  },
): Mapped<MappedDomain[]> {
  const notes: string[] = [];
  const out: MappedDomain[] = [];
  for (const d of domains ?? []) {
    const host = d.host?.trim().toLowerCase();
    if (!host) continue;
    if (d.domainType === "preview") continue;
    if (d.enabled === false) continue;

    let certProvider: CertProvider = "none";
    if (d.certificateType === "letsencrypt") certProvider = "letsencrypt";
    else if (d.certificateType === "custom" && !d.nativeRules)
      notes.push(reportText("domain.customCertificate", { host }));

    const path = (d.path ?? "/").trim();
    const pathPrefix = path === "/" ? "" : path;
    const internal = (d.internalPath ?? "").trim();
    if (internal && internal !== "/")
      notes.push(
        reportText("domain.pathRewrite", {
          host,
          internal,
          path: pathPrefix || "/",
        }),
      );
    const custom = (d.customEntrypoint ?? "").trim();
    if (custom && custom !== "web" && custom !== "websecure")
      notes.push(reportText("domain.entrypoint", { host, entrypoint: custom }));
    const service = opts.isCompose ? d.serviceName?.trim() || null : null;
    const read =
      opts.isCompose && service
        ? composeRoutePort(opts.compose, service)
        : null;
    const port = d.port ?? opts.fallbackPort ?? read;
    if (opts.isCompose && d.port == null && opts.fallbackPort == null)
      notes.push(
        port == null
          ? reportText("domain.noPort", { host })
          : reportText("domain.guessedPort", {
              host,
              service: service ?? "",
              port: String(port),
            }),
      );

    out.push({
      host,
      port,
      pathPrefix,
      stripPrefix: pathPrefix ? d.stripPath === true : false,
      certProvider,
      entrypoint:
        d.nativeRules?.entrypoint ??
        (d.https === false && certProvider === "none" ? "web" : "websecure"),
      service,
      generated: d.generated === true || isThrowawayHost(host),
      primary: d.primary === true,
      ...(d.nativeRules ? { rules: d.nativeRules } : {}),
    });
  }
  return { value: out, notes };
}
