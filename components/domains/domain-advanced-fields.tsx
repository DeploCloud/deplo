"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Route, ShieldCheck, Signpost, Waypoints } from "lucide-react";
import { Input } from "@/components/ui/input";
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
import type { DomainEntrypoint } from "@/lib/types/domain";
import {
  type DomainConfigState,
  advancedSummary,
  ENTRYPOINTS,
} from "./domain-config";
import { FieldGroup } from "./domain-field-group";

const ENTRYPOINT_AUTO = "auto";

export function DomainAdvancedFields({
  state,
  onChange,
  idPrefix,
  hostname,
  tunnel,
  autoDns,
}: {
  state: DomainConfigState;
  onChange: (next: DomainConfigState) => void;
  idPrefix: string;
  hostname?: string;
  tunnel: boolean;
  autoDns: boolean;
}) {
  const t = useTranslations("domains.config");
  const tDomains = useTranslations("domains");
  const tShared = useTranslations("shared");
  const code = (c: React.ReactNode) => <code className="font-mono">{c}</code>;
  const set = <K extends keyof DomainConfigState>(
    key: K,
    value: DomainConfigState[K],
  ) => onChange({ ...state, [key]: value });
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
  const showWww =
    !tunnel && counterpart != null && (!hasPath || state.www !== "none");
  const redirectingHost =
    state.www === "toCounterpart" ? host : (counterpart ?? "");

  return (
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
          {!tunnel && (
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
                    stripPath: e.target.value.trim() ? state.stripPath : false,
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
  );
}
