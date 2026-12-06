"use client";

import * as React from "react";
import {
  CheckCircle2,
  Globe,
  LifeBuoy,
  Mail,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Bone } from "@/components/ui/skeleton";
import { CloudflareIcon } from "@/components/shared/brand-icons";
import { Collapse } from "@/components/shared/collapse";
import type { PanelDns } from "@/lib/data/instance-settings/panel-address";
import type { InstanceSettings } from "@/lib/data/instance-settings/settings-store";
import { PanelAddressItem } from "./panel-address-card";
import { PanelBackupAddressCard } from "./panel-backup-address-card";
import { CertificateEmailItem } from "./certificates-card";
import { PanelHttpCard, usePanelHttps } from "./panel-http-card";
import { PanelTunnelCard } from "./panel-tunnel-card";
import { SettingCard, SettingItem } from "./setting-item";

// Switches sit in the card as they are; a field to type in opens with Change.
export function PanelAccessCard({ settings }: { settings: InstanceSettings }) {
  const https = usePanelHttps();
  const [dns, setDns] = React.useState<PanelDns | null>(null);
  const [email, setEmail] = React.useState<string | null>(null);

  return (
    <SettingCard title="Panel access">
      <Folding
        summary={(open) => (
          <SettingItem
            icon={Globe}
            title="Address"
            description={
              <span className="flex min-w-0 items-center gap-1.5 text-foreground">
                <span className="truncate font-mono">{settings.panelUrl}</span>
                {!settings.panelTunnelHostname && <DnsMark dns={dns} />}
              </span>
            }
            control={<ChangeButton onClick={open} />}
          />
        )}
        editor={(close) => (
          <PanelAddressItem
            settings={settings}
            cert={https.cert}
            onDns={setDns}
            control={<CloseButton onClick={close} />}
          />
        )}
      />
      <PanelBackupAddressCard settings={settings} cert={https.cert} />
      <PanelHttpCard https={https} />
      <Folding
        summary={(open) => (
          <SettingItem
            icon={Mail}
            title="Certificate email"
            description={email ?? "Not set yet."}
            control={<ChangeButton onClick={open} />}
          />
        )}
        editor={(close) => (
          <CertificateEmailItem
            onEmail={setEmail}
            control={<CloseButton onClick={close} />}
          />
        )}
      />
      <PanelTunnelCard settings={settings} />
    </SettingCard>
  );
}

export function PanelAccessSkeleton() {
  const rows: [React.ComponentType<{ className?: string }>, string, boolean][] =
    [
      [Globe, "Address", false],
      [LifeBuoy, "Backup address", true],
      [ShieldCheck, "HTTPS", true],
      [Mail, "Certificate email", false],
      [CloudflareIcon, "Cloudflare Tunnel", true],
    ];
  return (
    <SettingCard title="Panel access">
      {rows.map(([icon, title, toggle]) => (
        <SettingItem
          key={title}
          icon={icon}
          title={title}
          description={<Bone>https://deplo.example.com</Bone>}
          control={
            toggle ? (
              <Bone box>
                <Switch checked={false} disabled aria-hidden />
              </Bone>
            ) : (
              <ChangeButton />
            )
          }
        />
      ))}
    </SettingCard>
  );
}

// The editor stays mounted while folded, so an unsaved change waits in the save bar.
function Folding({
  summary,
  editor,
}: {
  summary: (open: () => void) => React.ReactNode;
  editor: (close: () => void) => React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  const id = React.useId();
  // The button just clicked goes inert, so focus moves to the side that opened.
  const flip = (to: boolean) => {
    setOpen(to);
    requestAnimationFrame(() => {
      const side = document.querySelector(`[id="${id}"] [data-side="${to}"]`);
      const target =
        side?.querySelector<HTMLElement>("input:not(:disabled)") ??
        side?.querySelector<HTMLElement>("button:not(:disabled)");
      target?.focus({ preventScroll: true });
    });
  };
  return (
    <div id={id}>
      <Collapse open={!open}>
        <div data-side="false">{summary(() => flip(true))}</div>
      </Collapse>
      <Collapse open={open}>
        <div data-side="true">{editor(() => flip(false))}</div>
      </Collapse>
    </div>
  );
}

function ChangeButton({ onClick }: { onClick?: () => void }) {
  return (
    <Button variant="outline" size="sm" onClick={onClick} disabled={!onClick}>
      Change
    </Button>
  );
}

function CloseButton({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="ghost" size="sm" onClick={onClick}>
      Close
    </Button>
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
