"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Lock } from "lucide-react";
import { Input } from "@/components/ui/input";
import { CloudflareNote } from "@/components/domains/cloudflare-note";
import { DocsLink } from "@/components/ui/docs-link";
import { FieldLabel } from "@/components/ui/info-tip";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useHostnameCertificate } from "./use-hostname-certificate";
import type { CertProvider } from "@/lib/types/domain";
import { type DomainConfigState, CERT_PROVIDERS } from "./domain-config";
import { DomainAdvancedFields } from "./domain-advanced-fields";
import { FieldGroup } from "./domain-field-group";
import { OwnCertificateNote } from "./own-certificate-note";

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

      {!tunnel && (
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

      <DomainAdvancedFields
        state={state}
        onChange={onChange}
        idPrefix={idPrefix}
        hostname={hostname}
        tunnel={tunnel}
        autoDns={autoDns}
      />
    </>
  );
}
