"use client";

import * as React from "react";
import { ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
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

  return { cert, loading };
}

export function PanelHttpCard({
  https: { cert, loading },
}: {
  https: ReturnType<typeof usePanelHttps>;
}) {
  const t = useTranslations("platform.https");
  const ta = useTranslations("platform.access");
  const tc = useTranslations("common");

  return (
    <SettingItem
      icon={ShieldCheck}
      title={ta("https")}
      info={t("info")}
      docs="panel.https"
      badge={
        cert &&
        (!cert.enabled ? (
          <Badge variant="destructive">{tc("off")}</Badge>
        ) : cert.certificateTrusted === false ? (
          <Badge variant="warning">{t("selfSigned")}</Badge>
        ) : (
          <Badge variant="muted">{tc("on")}</Badge>
        ))
      }
      description={<HttpsStatus cert={cert} loading={loading} />}
    />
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
