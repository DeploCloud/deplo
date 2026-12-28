"use client";

import * as React from "react";
import { CheckCircle2, Globe, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { AnimatedHeight } from "@/components/shared/animated-height";
import { CopyButton } from "@/components/shared/copy-button";
import { CloudflareNote } from "@/components/domains/cloudflare-note";
import { CloudflareIcon } from "@/components/shared/service-icons";
import { PanelAddressDialog } from "@/components/settings/panel-address-dialog";
import {
  useConfirmGate,
  useSavedDraft,
} from "@/components/shared/save-bar/save-bar";
import type { PanelHttps } from "./panel-http-card";
import { SettingItem } from "./setting-item";
import { gqlAction } from "@/lib/graphql-client";
import { isServerDisconnected } from "@/lib/server-connection";
import { dnsRecordsFor } from "@/lib/host-address";
import { cn } from "@/lib/utils";
import type { PanelDns } from "@/lib/data/instance-settings/panel-address";
import type { InstanceSettings } from "@/lib/data/instance-settings/settings-store";
import { Spinner } from "@/components/ui/spinner";

// Trimmed: a pasted space made the same address look like a change to confirm.
export const hostPart = (url: string) =>
  url.trim().replace(/^https?:\/\//i, "");

export function PanelAddressItem({
  settings,
  cert,
  onDns,
  control,
}: {
  settings: InstanceSettings;
  cert: PanelHttps | null;
  onDns: (dns: PanelDns) => void;
  control?: React.ReactNode;
}) {
  const t = useTranslations("platform.address");
  const ta = useTranslations("platform.access");
  const current = settings.storedPanelUrl ?? settings.panelUrl;
  const routed = cert && !cert.unavailable ? cert : null;
  const scheme = (routed ? routed.enabled : !current.startsWith("http://"))
    ? "https"
    : "http";
  const tunneled = settings.panelTunnelHostname !== null;
  const confirm = useConfirmGate();
  const toUrl = (value: string) =>
    value.trim() ? `${scheme}://${value.trim()}` : "";
  const draft = useSavedDraft(hostPart(current), {
    anchor: "panel-url-row",
    problem: (v) => (v.trim() ? null : t("required")),
    save: async (v) => {
      if (!(await confirm.ask())) return null;
      const url = toUrl(v);
      const res = await gqlAction(
        `mutation SetPanelUrl($url: String) { setPanelUrl(url: $url) { panelUrl } }`,
        { url },
      );
      // The proxy restarts to take the new name, and the answer is often lost with it.
      if (!res.ok && !isServerDisconnected()) return res;
      toast.success(t("moved", { host: v.trim() }), {
        description: t("movedHint"),
        duration: Infinity,
        action: {
          label: t("openMoved"),
          onClick: () => window.location.assign(url),
        },
      });
      return { ok: true };
    },
  });
  const target = toUrl(draft.value);
  const dirty = draft.dirty && target !== current;

  const [dns, setDns] = React.useState<PanelDns | null>(null);
  // What is typed is checked as it is typed: a name that points elsewhere is one the panel would not open on.
  React.useEffect(() => {
    if (tunneled || !target) return;
    let stale = false;
    const check = async () => {
      setDns(null);
      const res = await gqlAction<{ panelDns: PanelDns }, PanelDns | null>(
        `mutation PanelDns($address: String) { panelDns(address: $address) { status host resolved ipv6 } }`,
        { address: target },
        (d) => d.panelDns,
      );
      if (stale) return;
      // Unanswered is unknown, not still checking: it would spin for good.
      const read = res.ok ? res.data : null;
      setDns(read ?? { status: "unknown", host: "", resolved: [], ipv6: null });
      if (read && !dirty) onDns(read);
    };
    const timer = setTimeout(() => void check(), dirty ? 500 : 0);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [target, dirty, onDns, tunneled]);
  const elsewhere =
    dirty && (dns?.status === "pending" || dns?.status === "misconfigured");

  return (
    <SettingItem
      icon={Globe}
      title={ta("address")}
      htmlFor="panel-url"
      changed={draft.dirty}
      info={t("info")}
      docs="panel.address"
      control={control}
      badge={
        settings.panelUrlSource !== "stored" && (
          <Badge variant="muted">
            {t(`source.${settings.panelUrlSource}`)}
          </Badge>
        )
      }
    >
      <div id="panel-url-row" className="relative w-full max-w-sm">
        <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center font-mono text-sm text-muted-foreground select-none">
          {scheme}://
        </span>
        <Input
          id="panel-url"
          value={draft.value}
          onChange={(e) => draft.set(hostPart(e.target.value))}
          placeholder="deplo.example.com"
          autoComplete="off"
          spellCheck={false}
          disabled={tunneled}
          className={`w-full font-mono text-sm ${
            scheme === "https"
              ? "pl-[calc(0.75rem_+_8ch)]"
              : "pl-[calc(0.75rem_+_7ch)]"
          }`}
        />
      </div>
      {tunneled ? (
        <TunnelNote />
      ) : (
        <AnimatedHeight scroll={false}>
          <PanelDnsBlock dns={dns} serverIp={settings.deploHostIp} />
        </AnimatedHeight>
      )}
      <PanelAddressDialog
        open={confirm.open}
        onOpenChange={(o) => !o && confirm.cancel()}
        url={dirty ? target : ""}
        title={ta("moveTo", { url: target })}
        confirmLabel={ta("changeAddress")}
        notes={[
          ...(elsewhere
            ? [
                {
                  severity: "critical" as const,
                  text: t("notHereYet", { host: draft.value.trim() }),
                },
              ]
            : []),
          { severity: "minor", text: ta("proxyRestarts") },
        ]}
        onConfirm={async () => {
          confirm.confirm();
          return { ok: true };
        }}
      />
    </SettingItem>
  );
}

function TunnelNote() {
  const t = useTranslations("platform.address");
  return (
    <p className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
      <CloudflareIcon className="size-4 text-[#f38020]" />
      {t("tunnelNote")}
    </p>
  );
}

function AddServerHint({ className }: { className?: string }) {
  const t = useTranslations("platform.address");
  return (
    <p className={cn("text-sm text-muted-foreground", className)}>
      {t("addServerHint")}
    </p>
  );
}

function PanelDnsBlock({
  dns,
  serverIp,
}: {
  dns: PanelDns | null;
  serverIp: string | null;
}) {
  const t = useTranslations("platform.address");
  if (!dns)
    return (
      <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Spinner className="size-4" />
        {t("checking")}
      </p>
    );

  if (dns.status === "cloudflare")
    return <CloudflareNote serverIp={serverIp} />;

  if (dns.status === "valid")
    return (
      <p className="flex flex-wrap items-center gap-1.5 text-sm">
        <CheckCircle2 className="size-4 text-[var(--success)]" />
        <span className="font-mono">{dns.host}</span>
        <span className="text-muted-foreground">{t("pointsHere")}</span>
      </p>
    );

  if (dns.status === "unknown")
    return serverIp || dns.ipv6 ? null : <AddServerHint />;

  const off = dns.status === "misconfigured";
  const records = dnsRecordsFor(serverIp, dns.ipv6);
  return (
    <div>
      <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
        {off && <TriangleAlert className="size-4 text-[var(--warning)]" />}
        {off ? t("resolvesElsewhere") : t("notResolving")}
      </p>
      {off && dns.resolved.length > 0 && (
        <p className="mt-1 max-w-md text-sm text-balance text-muted-foreground">
          {t.rich("answersWith", {
            ips: dns.resolved.join(", "),
            mono: (c) => <span className="font-mono">{c}</span>,
          })}
        </p>
      )}
      {records.length > 0 ? (
        <div className="mt-1 overflow-x-auto rounded-lg border border-border">
          <div className="grid min-w-[22rem] grid-cols-[3.5rem_1fr_auto] gap-x-4 border-b border-border px-3 py-1.5 text-xs text-muted-foreground">
            <span>{t("type")}</span>
            <span>{t("name")}</span>
            <span>{t("value")}</span>
          </div>
          {records.map((r) => (
            <div
              key={r.type}
              className="grid min-w-[22rem] grid-cols-[3.5rem_1fr_auto] items-center gap-x-4 px-3 py-1.5 font-mono text-sm"
            >
              <span>{r.type}</span>
              <span className="truncate">{dns.host}</span>
              <span className="flex items-center gap-1">
                {r.value}
                <CopyButton value={r.value} className="size-6" />
              </span>
            </div>
          ))}
        </div>
      ) : (
        <AddServerHint className="mt-1" />
      )}
    </div>
  );
}
