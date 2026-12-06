"use client";

import * as React from "react";
import {
  CheckCircle2,
  Globe,
  LifeBuoy,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Bone } from "@/components/ui/skeleton";
import { CloudflareIcon } from "@/components/shared/brand-icons";
import { RevealChip } from "@/components/shared/reveal-chip";
import type { PanelDns } from "@/lib/data/instance-settings/panel-address";
import type { InstanceSettings } from "@/lib/data/instance-settings/settings-store";
import { PanelAddressItem } from "./panel-address-card";
import {
  backupAddress,
  PanelBackupAddressCard,
} from "./panel-backup-address-card";
import { CertificateEmailItem } from "./certificates-card";
import {
  PanelHttpCard,
  usePanelHttps,
  type PanelHttps,
} from "./panel-http-card";
import { PanelTunnelCard } from "./panel-tunnel-card";
import { SettingCard } from "./setting-item";

export function PanelAccessCard({ settings }: { settings: InstanceSettings }) {
  const https = usePanelHttps();
  const [dns, setDns] = React.useState<PanelDns | null>(null);
  const [email, setEmail] = React.useState<string | null>(null);
  const tunnel = settings.panelTunnelHostname;

  return (
    <SettingCard title="Panel access">
      <AccessItem
        icon={Globe}
        label="Address"
        value={
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-mono">{settings.panelUrl}</span>
            {!tunnel && <DnsMark dns={dns} />}
          </span>
        }
      >
        <PanelAddressItem
          settings={settings}
          cert={https.cert}
          onDns={setDns}
        />
      </AccessItem>
      <AccessItem
        icon={LifeBuoy}
        label="Backup address"
        value={<BackupValue settings={settings} cert={https.cert} />}
      >
        <PanelBackupAddressCard settings={settings} cert={https.cert} />
      </AccessItem>
      <AccessItem
        icon={ShieldCheck}
        label="HTTPS"
        value={<HttpsValue cert={https.cert} email={email} />}
      >
        <PanelHttpCard https={https} />
        <CertificateEmailItem onEmail={setEmail} />
      </AccessItem>
      <AccessItem
        icon={CloudflareIcon}
        label="Cloudflare Tunnel"
        value={tunnel ? `On · ${tunnel}` : "Off"}
        action={tunnel ? "Change" : "Set up"}
      >
        <PanelTunnelCard settings={settings} />
      </AccessItem>
    </SettingCard>
  );
}

export function PanelAccessSkeleton() {
  return (
    <SettingCard title="Panel access">
      {[Globe, LifeBuoy, ShieldCheck, CloudflareIcon].map((icon, i) => (
        <Summary
          key={i}
          icon={icon}
          label={<Bone>Backup address</Bone>}
          value={<Bone>https://deplo.example.com</Bone>}
          action={
            <Button variant="outline" size="sm" disabled>
              Change
            </Button>
          }
        />
      ))}
    </SettingCard>
  );
}

// The editor stays mounted while folded, so an unsaved change waits in the save bar.
function AccessItem({
  icon,
  label,
  value,
  action = "Change",
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: React.ReactNode;
  action?: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <div>
      {!open && (
        <Summary
          icon={icon}
          label={label}
          value={value}
          action={
            <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
              {action}
            </Button>
          }
        />
      )}
      <div hidden={!open}>
        <div className="divide-y divide-border">{children}</div>
        <div className="flex justify-end px-4 pb-4 sm:px-5">
          <Button variant="outline" size="sm" onClick={() => setOpen(false)}>
            Done
          </Button>
        </div>
      </div>
    </div>
  );
}

function Summary({
  icon: Icon,
  label,
  value,
  action,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: React.ReactNode;
  value: React.ReactNode;
  action: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3.5 sm:px-5">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Icon className="size-3.5 shrink-0" />
          {label}
        </p>
        <div className="text-sm">{value}</div>
      </div>
      <div className="shrink-0">{action}</div>
    </div>
  );
}

function DnsMark({ dns }: { dns: PanelDns | null }) {
  if (dns?.status === "valid")
    return (
      <CheckCircle2
        aria-label="Points at this server"
        className="size-4 shrink-0 text-success"
      />
    );
  if (dns?.status === "misconfigured" || dns?.status === "pending")
    return (
      <TriangleAlert
        aria-label="Does not point at this server"
        className="size-4 shrink-0 text-warning"
      />
    );
  return null;
}

function BackupValue({
  settings,
  cert,
}: {
  settings: InstanceSettings;
  cert: PanelHttps | null;
}) {
  const [revealed, setRevealed] = React.useState(false);
  const url = backupAddress(settings, cert);
  if (!url)
    return <span className="text-muted-foreground">Not set up yet</span>;
  if (settings.panelFallbackDisabled) return "Off";
  return (
    // As wide as the address in full, never wider than the row: the font sets what 1ch is.
    <RevealChip
      className="max-w-full font-mono text-xs"
      style={{ width: `calc(${url.length}ch + 4.5rem)` }}
      value={url}
      revealed={revealed}
      onToggle={() => setRevealed((v) => !v)}
      onCopy={() => url}
      copyLabel="Copy the backup address"
      labels={{
        reveal: "Reveal the backup address",
        hide: "Hide the backup address",
      }}
    />
  );
}

function HttpsValue({
  cert,
  email,
}: {
  cert: PanelHttps | null;
  email: string | null;
}) {
  if (!cert) return <Bone>On · certificate for ops@example.com</Bone>;
  if (cert.unavailable)
    return <span className="text-muted-foreground">{cert.unavailable}</span>;
  if (!cert.enabled) return <span className="text-warning">Off</span>;
  if (cert.certificateTrusted === false) return "On · self-signed certificate";
  return email ? (
    <>
      On{" "}
      <span className="text-muted-foreground">· certificate for {email}</span>
    </>
  ) : (
    "On"
  );
}
