"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import {
  Lock,
  Route,
  ShieldCheck,
  Signpost,
  TriangleAlert,
  Waypoints,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { CloudflareNote } from "@/components/domains/cloudflare-note";
import { DocsLink } from "@/components/ui/docs-link";
import { FieldLabel } from "@/components/ui/info-tip";
import { Switch } from "@/components/ui/switch";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { wwwCounterpart, type WwwRedirect } from "@/lib/domains/www-redirect";
import { titleClass } from "@/components/shared/page-header";
import { cn } from "@/lib/utils";
import {
  useHostnameCertificate,
  type HostnameCertificate,
} from "./use-hostname-certificate";
import type {
  CertProvider,
  DomainEntrypoint,
  DomainStatus,
} from "@/lib/types/domain";
import { useFormats } from "@/lib/i18n/format";

export const ENTRYPOINTS: { value: DomainEntrypoint; label: string }[] = [
  { value: "websecure", label: "HTTPS - websecure (:443)" },
  { value: "web", label: "HTTP - web (:80)" },
];

const ENTRYPOINT_AUTO = "auto";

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

export function parseMiddlewares(text: string): string[] {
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

function OwnCertificateNote({
  certificate,
}: {
  certificate: HostnameCertificate | null;
}) {
  const t = useTranslations("domains.config.ownCertificate");
  const f = useFormats();
  if (!certificate)
    return (
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <TriangleAlert className="mt-0.5 size-3 shrink-0 text-warning" />
        <span>
          {t("none")} <DocsLink topic="certificates.custom" />
        </span>
      </p>
    );
  const values = {
    subject: certificate.subject,
    date: f.date(certificate.notAfter),
    count: Math.max(certificate.expiresInDays, 0),
    mono: (c: React.ReactNode) => <span className="font-mono">{c}</span>,
  };
  return (
    <p className="text-xs text-muted-foreground">
      {certificate.expiresInDays <= 21
        ? t.rich("coveredDaysLeft", values)
        : t.rich("covered", values)}
    </p>
  );
}

function FieldGroup({
  icon: Icon,
  title,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <fieldset className="space-y-3">
      <legend className={cn("flex items-center gap-2", titleClass.group)}>
        <Icon className="size-3.5" />
        {title}
      </legend>
      <div className="space-y-4">{children}</div>
    </fieldset>
  );
}

export function DomainConfigFields({
  state,
  onChange,
  idPrefix,
  services = [],
  proxied = false,
  hostname,
  serverIp,
  tunnel = false,
  autoDns = false,
  pickCertificate = false,
}: {
  state: DomainConfigState;
  onChange: (next: DomainConfigState) => void;
  idPrefix: string;
  services?: string[];
  proxied?: boolean;
  serverIp?: string | null;
  hostname?: string;
  // Served through a Cloudflare Tunnel: Cloudflare owns HTTPS, so none of it is offered.
  tunnel?: boolean;
  // Deplo keeps its record in Cloudflare: the proxy switch sits beside the tunnel's, not here.
  autoDns?: boolean;
  // A new domain: an uploaded certificate that covers the name is chosen until the user picks.
  pickCertificate?: boolean;
}) {
  const t = useTranslations("domains.config");
  const tDomains = useTranslations("domains");
  const tShared = useTranslations("shared");
  const code = (c: React.ReactNode) => <code className="font-mono">{c}</code>;
  const set = <K extends keyof DomainConfigState>(
    key: K,
    value: DomainConfigState[K],
  ) => onChange({ ...state, [key]: value });

  const certificate = useHostnameCertificate(hostname ?? "");
  const picked = React.useRef<{
    by: "user" | "auto" | null;
    was: CertProvider;
  }>({ by: null, was: state.certProvider });
  const latest = React.useRef({ state, onChange });
  React.useEffect(() => {
    latest.current = { state, onChange };
  });
  React.useEffect(() => {
    if (!pickCertificate || certificate === undefined) return;
    const { state: now, onChange: change } = latest.current;
    if (picked.current.by === "user") return;
    if (certificate && now.certProvider !== "custom") {
      picked.current = { by: "auto", was: now.certProvider };
      change({ ...now, certProvider: "custom" });
    } else if (!certificate && picked.current.by === "auto") {
      change({ ...now, certProvider: picked.current.was });
      picked.current = { by: null, was: picked.current.was };
    }
  }, [certificate, pickCertificate]);

  const isCompose = services.length > 0;
  const noCert = state.certProvider === "none";
  const rawPath = state.path.trim();
  const hasPath = rawPath.length > 0;
  const pathError = !hasPath
    ? null
    : !rawPath.startsWith("/")
      ? t("errors.pathSlash")
      : rawPath.includes("`")
        ? t("errors.pathBacktick")
        : null;
  const sampleIn = `${rawPath.replace(/\/+$/, "")}/users`;
  const sampleOut = state.stripPath ? "/users" : sampleIn;

  const entrypointValue =
    noCert || !state.manualEntrypoint ? ENTRYPOINT_AUTO : state.entrypoint;
  const summary = advancedSummary(
    {
      ...state,
      proxied: autoDns ? false : state.proxied,
      manualEntrypoint: tunnel ? false : state.manualEntrypoint,
    },
    tDomains,
    hostname,
  );

  const host = (hostname ?? "").trim();
  const counterpart = wwwCounterpart(host);
  const managed = tunnel;
  const showWww =
    !managed && counterpart != null && (!hasPath || state.www !== "none");
  const redirectingHost =
    state.www === "toCounterpart" ? host : (counterpart ?? "");

  return (
    <>
      {proxied && !tunnel && !autoDns && <CloudflareNote serverIp={serverIp} />}
      {isCompose && (
        <div className="space-y-2">
          <FieldLabel
            htmlFor={`${idPrefix}-service`}
            info={t("containerInfo")}
            docs="compose.differences"
          >
            {t("container")}
          </FieldLabel>
          <Select
            value={state.service}
            onValueChange={(v) => set("service", v)}
          >
            <SelectTrigger id={`${idPrefix}-service`}>
              <SelectValue placeholder={t("selectContainer")} />
            </SelectTrigger>
            <SelectContent>
              {services.map((s) => (
                <SelectItem key={s} value={s}>
                  {s}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      <div className="space-y-2">
        <FieldLabel
          htmlFor={`${idPrefix}-port`}
          info={isCompose ? t("portInfoCompose") : t("portInfo")}
          docs="build.port"
        >
          {t("port")}
        </FieldLabel>
        <Input
          id={`${idPrefix}-port`}
          type="number"
          inputMode="numeric"
          min={1}
          max={65535}
          value={state.port}
          onChange={(e) => set("port", e.target.value)}
          placeholder={t("portPlaceholder")}
          className="[appearance:textfield] font-mono text-sm [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        />
      </div>

      {tunnel && (
        <p className="text-xs text-muted-foreground">
          {t("tunnelNote")} <DocsLink topic="domains.automaticDnsTunnel" />
        </p>
      )}

      {!managed && (
        <FieldGroup icon={Lock} title="HTTPS">
          <div className="space-y-2">
            <FieldLabel
              htmlFor={`${idPrefix}-cert`}
              info={
                proxied ? t("certificateInfoProxied") : t("certificateInfo")
              }
              docs="domains.certificates"
            >
              {t("certificate")}
            </FieldLabel>
            <Select
              value={state.certProvider}
              onValueChange={(v) => {
                picked.current = { by: "user", was: state.certProvider };
                onChange({
                  ...state,
                  certProvider: v as CertProvider,
                  manualEntrypoint:
                    v === "none" ? false : state.manualEntrypoint,
                });
              }}
            >
              <SelectTrigger id={`${idPrefix}-cert`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CERT_PROVIDERS.map((c) => (
                  <SelectItem key={c} value={c}>
                    {t(`certProviders.${c}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {state.certProvider === "custom" && certificate !== undefined && (
              <OwnCertificateNote certificate={certificate} />
            )}
          </div>
        </FieldGroup>
      )}

      <Accordion type="single" collapsible className="border-t border-border">
        <AccordionItem value="advanced" className="border-none">
          <AccordionTrigger className="group gap-3 rounded-xl py-3 hover:no-underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <span className="flex min-w-0 flex-1 items-center gap-3">
              <span className="shrink-0 group-hover:underline">
                {tShared("advancedSettings")}
              </span>
              {summary ? (
                <span className="ml-auto truncate text-xs font-normal text-muted-foreground group-data-[state=open]:hidden">
                  {summary}
                </span>
              ) : null}
            </span>
          </AccordionTrigger>

          <AccordionContent className="space-y-6 pt-2 text-foreground">
            {!managed && (
              <FieldGroup icon={Waypoints} title={t("groups.proxy")}>
                {!autoDns && (
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2">
                    <FieldLabel
                      htmlFor={`${idPrefix}-proxied`}
                      className="cursor-pointer font-normal"
                      info={t("behindProxyInfo")}
                      docs="domains.dnsStates"
                    >
                      {t("behindProxy")}
                    </FieldLabel>
                    <Switch
                      id={`${idPrefix}-proxied`}
                      checked={state.proxied}
                      onCheckedChange={(c) => set("proxied", c)}
                    />
                  </div>
                )}

                <div className="space-y-2">
                  <FieldLabel
                    htmlFor={`${idPrefix}-entrypoint`}
                    info={t.rich("entrypointInfo", { code })}
                    docs="domains.certificates"
                  >
                    {t("entrypoint")}
                  </FieldLabel>
                  <Select
                    value={entrypointValue}
                    disabled={noCert}
                    onValueChange={(v) =>
                      v === ENTRYPOINT_AUTO
                        ? onChange({ ...state, manualEntrypoint: false })
                        : onChange({
                            ...state,
                            manualEntrypoint: true,
                            entrypoint: v as DomainEntrypoint,
                          })
                    }
                  >
                    <SelectTrigger id={`${idPrefix}-entrypoint`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ENTRYPOINT_AUTO}>
                        {noCert
                          ? t("entrypointAutoHttp")
                          : t("entrypointAutoHttps")}
                      </SelectItem>
                      {ENTRYPOINTS.map((e) => (
                        <SelectItem key={e.value} value={e.value}>
                          {e.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </FieldGroup>
            )}

            <FieldGroup icon={ShieldCheck} title={t("groups.security")}>
              <div className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2">
                <FieldLabel
                  htmlFor={`${idPrefix}-security-headers`}
                  className="cursor-pointer font-normal"
                  info={t("securityHeadersInfo")}
                  docs="domains.security"
                >
                  {t("securityHeaders")}
                </FieldLabel>
                <Switch
                  id={`${idPrefix}-security-headers`}
                  checked={state.securityHeaders}
                  onCheckedChange={(c) => set("securityHeaders", c)}
                />
              </div>
              <div className="space-y-2">
                <FieldLabel
                  htmlFor={`${idPrefix}-cors`}
                  info={t.rich("allowedOriginsInfo", { code })}
                  docs="domains.security"
                >
                  {t("allowedOrigins")}{" "}
                  <span className="text-xs font-normal text-muted-foreground">
                    {tDomains("optional")}
                  </span>
                </FieldLabel>
                <Input
                  id={`${idPrefix}-cors`}
                  value={state.corsOrigins}
                  onChange={(e) => set("corsOrigins", e.target.value)}
                  placeholder="https://app.acme.com"
                  autoComplete="off"
                  spellCheck={false}
                  className="font-mono text-sm"
                />
              </div>
            </FieldGroup>

            {showWww && (
              <FieldGroup icon={Signpost} title={t("groups.redirect")}>
                <div className="space-y-2">
                  <FieldLabel
                    htmlFor={`${idPrefix}-www`}
                    info={t("wwwInfo")}
                    docs="domains.redirects"
                  >
                    {t("www")}
                  </FieldLabel>
                  <Select
                    value={state.www}
                    onValueChange={(v) => set("www", v as WwwRedirect)}
                  >
                    <SelectTrigger id={`${idPrefix}-www`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{t("noRedirect")}</SelectItem>
                      <SelectItem value="toThis">
                        {counterpart} → {host}
                      </SelectItem>
                      <SelectItem value="toCounterpart">
                        {host} → {counterpart}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  {state.www !== "none" && (
                    <p className="text-xs text-muted-foreground">
                      {t.rich("wwwAdded", {
                        host: redirectingHost,
                        mono: (c) => <span className="font-mono">{c}</span>,
                      })}
                    </p>
                  )}
                </div>
              </FieldGroup>
            )}

            <FieldGroup icon={Route} title={t("groups.routing")}>
              <div className="space-y-2">
                <FieldLabel
                  htmlFor={`${idPrefix}-path`}
                  info={t("pathInfo")}
                  docs="domains.pathRouting"
                >
                  {t("path")}{" "}
                  <span className="text-xs font-normal text-muted-foreground">
                    {tDomains("optional")}
                  </span>
                </FieldLabel>
                <Input
                  id={`${idPrefix}-path`}
                  value={state.path}
                  onChange={(e) =>
                    onChange({
                      ...state,
                      path: e.target.value,
                      stripPath: e.target.value.trim()
                        ? state.stripPath
                        : false,
                    })
                  }
                  placeholder="/api"
                  autoComplete="off"
                  spellCheck={false}
                  className="font-mono text-sm"
                />
              </div>

              {hasPath && (
                <div className="space-y-2 rounded-xl border border-border px-3 py-2">
                  <div className="flex items-center justify-between gap-3">
                    <FieldLabel
                      htmlFor={`${idPrefix}-strip`}
                      className="cursor-pointer font-normal"
                      info={t.rich("stripInfo", { code })}
                      docs="domains.pathRouting"
                    >
                      {t("strip")}
                    </FieldLabel>
                    <Switch
                      id={`${idPrefix}-strip`}
                      checked={state.stripPath}
                      onCheckedChange={(c) => set("stripPath", c)}
                    />
                  </div>
                  {pathError ? (
                    <p className="text-xs text-muted-foreground">{pathError}</p>
                  ) : (
                    <p className="text-xs break-all text-muted-foreground">
                      <span className="font-mono">{sampleIn}</span>
                      {" → "}
                      <span className="font-mono">{sampleOut}</span>
                    </p>
                  )}
                </div>
              )}

              <div className="space-y-2">
                <FieldLabel
                  htmlFor={`${idPrefix}-middlewares`}
                  info={t.rich("middlewaresInfo", { code })}
                  docs="domains.overview"
                >
                  {t("middlewares")}{" "}
                  <span className="text-xs font-normal text-muted-foreground">
                    {tDomains("optional")}
                  </span>
                </FieldLabel>
                <Input
                  id={`${idPrefix}-middlewares`}
                  value={state.middlewares}
                  onChange={(e) => set("middlewares", e.target.value)}
                  placeholder="redirect-https"
                  autoComplete="off"
                  spellCheck={false}
                  className="font-mono text-sm"
                />
              </div>
            </FieldGroup>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </>
  );
}
