"use client";

import * as React from "react";
import { CheckCircle2, Globe, Loader2, TriangleAlert } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { CopyButton } from "@/components/shared/copy-button";
import { CloudflareNote } from "@/components/domains/cloudflare-note";
import { CloudflareIcon } from "@/components/shared/brand-icons";
import { PanelAddressDialog } from "@/components/settings/panel-address-dialog";
import {
  useConfirmGate,
  useSavedDraft,
} from "@/components/shared/save-bar/save-bar";
import type { PanelHttps } from "./panel-http-card";
import { SettingItem } from "./setting-item";
import { gqlAction } from "@/lib/graphql-client";
import { dnsRecordsFor } from "@/lib/host-address";
import { cn } from "@/lib/utils";
import type { PanelDns } from "@/lib/data/instance-settings/panel-address";
import type { InstanceSettings } from "@/lib/data/instance-settings/settings-store";

export const SOURCE_LABEL: Record<InstanceSettings["panelUrlSource"], string> =
  {
    stored: "Set here",
    environment: "From the installer",
    request: "Guessed from your browser",
  };

export const hostPart = (url: string) => url.replace(/^https?:\/\//i, "");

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
    problem: (v) => (v.trim() ? null : "Enter the address Deplo answers on"),
    save: async (v) => {
      if (!(await confirm.ask())) return null;
      const res = await gqlAction(
        `mutation SetPanelUrl($url: String) { setPanelUrl(url: $url) { panelUrl } }`,
        { url: toUrl(v) },
      );
      if (res.ok) void checkDns();
      return res;
    },
  });
  const target = toUrl(draft.value);
  const dirty = draft.dirty && target !== current;

  const [dns, setDns] = React.useState<PanelDns | null>(null);
  const checkDns = React.useCallback(async () => {
    const res = await gqlAction<{ panelDns: PanelDns }, PanelDns | null>(
      `mutation PanelDns { panelDns { status host resolved ipv6 } }`,
      undefined,
      (d) => d.panelDns,
    );
    if (!res.ok || !res.data) return;
    setDns(res.data);
    onDns(res.data);
  }, [onDns]);

  React.useEffect(() => {
    if (!tunneled) void checkDns();
  }, [checkDns, tunneled]);

  return (
    <SettingItem
      icon={Globe}
      title="Address"
      htmlFor="panel-url"
      changed={draft.dirty}
      info="Install commands, deploy hooks and invite links are built from this address. Point its DNS at this server first."
      docs="panel.address"
      control={control}
      badge={
        settings.panelUrlSource !== "stored" && (
          <Badge variant="muted">{SOURCE_LABEL[settings.panelUrlSource]}</Badge>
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
        <PanelDnsBlock dns={dns} serverIp={settings.deploHostIp} />
      )}
      <PanelAddressDialog
        open={confirm.open}
        onOpenChange={(o) => !o && confirm.cancel()}
        url={dirty ? target : ""}
        title={`Move the panel to ${target}?`}
        confirmLabel="Change address"
        onConfirm={async () => {
          confirm.confirm();
          return { ok: true };
        }}
      />
    </SettingItem>
  );
}

function TunnelNote() {
  return (
    <p className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
      <CloudflareIcon className="size-4 text-[#f38020]" />
      The Cloudflare Tunnel below serves the panel, so its address changes
      there.
    </p>
  );
}

function AddServerHint({ className }: { className?: string }) {
  return (
    <p className={cn("text-sm text-muted-foreground", className)}>
      Add this server on Settings, Servers and Deplo can tell you which address
      to point it at.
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
  if (!dns)
    return (
      <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        Checking where this address points
      </p>
    );

  if (dns.status === "cloudflare")
    return <CloudflareNote serverIp={serverIp} />;

  if (dns.status === "valid")
    return (
      <p className="flex flex-wrap items-center gap-1.5 text-sm">
        <CheckCircle2 className="size-4 text-[var(--success)]" />
        <span className="font-mono">{dns.host}</span>
        <span className="text-muted-foreground">points at this server</span>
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
        {off ? "It resolves somewhere else" : "It does not resolve yet"}
      </p>
      {off && dns.resolved.length > 0 && (
        <p className="mt-1 text-sm text-muted-foreground">
          Answers with{" "}
          <span className="font-mono">{dns.resolved.join(", ")}</span>
        </p>
      )}
      {records.length > 0 ? (
        <div className="mt-1 overflow-x-auto rounded-lg border border-border">
          <div className="grid min-w-[22rem] grid-cols-[3.5rem_1fr_auto] gap-x-4 border-b border-border px-3 py-1.5 text-xs text-muted-foreground">
            <span>Type</span>
            <span>Name</span>
            <span>Value</span>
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
