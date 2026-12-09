"use client";

import * as React from "react";
import { ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { PanelAddressDialog } from "@/components/settings/panel-address-dialog";
import {
  useConfirmGate,
  useSavedDraft,
} from "@/components/shared/save-bar/save-bar";
import { gqlAction } from "@/lib/graphql-client";
import { SettingItem } from "./setting-item";

export type PanelHttps = {
  domain: string | null;
  fallbackDomain: string | null;
  enabled: boolean;
  certificateTrusted: boolean | null;
  unavailable: string | null;
};

const PANEL_HTTPS_FIELDS =
  "domain fallbackDomain enabled certificateTrusted unavailable";

export function usePanelHttps(): {
  cert: PanelHttps | null;
  loading: boolean;
  setCert: (c: PanelHttps | null) => void;
} {
  const [cert, setCert] = React.useState<PanelHttps | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    void (async () => {
      const res = await gqlAction<{ panelHttps: PanelHttps }>(
        `mutation PanelHttps { panelHttps { ${PANEL_HTTPS_FIELDS} } }`,
      );
      setLoading(false);
      if (res.ok) setCert(res.data?.panelHttps ?? null);
    })();
  }, []);

  return { cert, loading, setCert };
}

export function PanelHttpCard({
  https: { cert, loading, setCert },
}: {
  https: ReturnType<typeof usePanelHttps>;
}) {
  const t = useTranslations("platform.https");
  const ta = useTranslations("platform.access");
  const tc = useTranslations("common");
  const confirm = useConfirmGate();
  const draft = useSavedDraft(cert?.enabled ?? false, {
    anchor: "panel-http-row",
    save: async (next) => {
      if (!(await confirm.ask())) return null;
      const res = await gqlAction<{ setPanelHttps: PanelHttps }>(
        `mutation SetPanelHttps($enabled: Boolean!) {
        setPanelHttps(enabled: $enabled) { ${PANEL_HTTPS_FIELDS} }
      }`,
        { enabled: next },
      );
      if (res.ok) setCert(res.data?.setPanelHttps ?? null);
      return res;
    },
  });

  const enabled = cert?.enabled ?? false;
  const untrusted = !!cert?.enabled && cert.certificateTrusted === false;
  return (
    <SettingItem
      id="panel-http-row"
      changed={draft.dirty}
      icon={ShieldCheck}
      title={ta("https")}
      htmlFor="panel-http"
      info={t("info")}
      docs="panel.https"
      badge={
        cert &&
        (!cert.enabled ? (
          <Badge variant="destructive">{tc("off")}</Badge>
        ) : untrusted ? (
          <Badge variant="warning">{t("selfSigned")}</Badge>
        ) : (
          <Badge variant="muted">{tc("on")}</Badge>
        ))
      }
      description={<HttpsStatus cert={cert} loading={loading} />}
      control={
        <Switch
          id="panel-http"
          checked={draft.value}
          disabled={loading || !cert || !!cert.unavailable}
          onCheckedChange={draft.set}
          aria-label={ta("https")}
        />
      }
    >
      {cert?.domain && (
        <PanelAddressDialog
          open={confirm.open}
          onOpenChange={(o) => !o && confirm.cancel()}
          url={`${enabled ? "http" : "https"}://${cert.domain}`}
          title={ta("serveAt", {
            url: `${enabled ? "http" : "https"}://${cert.domain}`,
          })}
          confirmLabel={enabled ? t("turnOff") : t("turnOn")}
          notes={[
            enabled
              ? { severity: "critical" as const, text: t("noteUnencrypted") }
              : { severity: "manual" as const, text: t("noteReachable") },
            { severity: "minor" as const, text: ta("proxyRestarts") },
          ]}
          onConfirm={async () => {
            confirm.confirm();
            return { ok: true };
          }}
        />
      )}
    </SettingItem>
  );
}

function HttpsStatus({
  cert,
  loading,
}: {
  cert: PanelHttps | null;
  loading: boolean;
}) {
  const t = useTranslations("platform.https");
  if (loading) return "\u00a0";
  if (!cert) return null;
  if (cert.unavailable) return cert.unavailable;
  if (!cert.enabled)
    return <span className="text-[var(--warning)]">{t("unencrypted")}</span>;
  if (cert.certificateTrusted === false) return t("untrusted");
  return t("letsEncrypt");
}
