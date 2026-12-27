"use client";

import * as React from "react";
import {
  CheckCircle2,
  Globe,
  LifeBuoy,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Bone } from "@/components/ui/skeleton";
import { CloudflareIcon } from "@/components/shared/service-icons";
import { Collapse } from "@/components/shared/collapse";
import type { PanelDns } from "@/lib/data/instance-settings/panel-address";
import type { InstanceSettings } from "@/lib/data/instance-settings/settings-store";
import { PanelAddressItem } from "./panel-address-card";
import { PanelBackupAddressCard } from "./panel-backup-address-card";
import { PanelHttpCard, usePanelHttps } from "./panel-http-card";
import { PanelTunnelCard } from "./panel-tunnel-card";
import { SettingCard, SettingItem } from "./setting-item";

// Switches sit in the card as they are; a field to type in opens with Change.
export function PanelAccessCard({ settings }: { settings: InstanceSettings }) {
  const t = useTranslations("platform.access");
  const https = usePanelHttps();
  const [dns, setDns] = React.useState<PanelDns | null>(null);

  return (
    <SettingCard title={t("title")}>
      <Folding
        summary={(open) => (
          <SettingItem
            icon={Globe}
            title={t("address")}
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
      <PanelTunnelCard settings={settings} />
    </SettingCard>
  );
}

export function PanelAccessSkeleton() {
  const t = useTranslations("platform.access");
  const rows: [
    React.ComponentType<{ className?: string }>,
    string,
    "change" | "toggle" | null,
  ][] = [
    [Globe, t("address"), "change"],
    [LifeBuoy, t("backupAddress"), "toggle"],
    [ShieldCheck, t("https"), null],
    [CloudflareIcon, t("tunnel"), "toggle"],
  ];
  return (
    <SettingCard title={t("title")}>
      {rows.map(([icon, title, control]) => (
        <SettingItem
          key={title}
          icon={icon}
          title={title}
          description={<Bone>https://deplo.example.com</Bone>}
          control={
            control === "toggle" ? (
              <Bone box>
                <Switch checked={false} disabled aria-hidden />
              </Bone>
            ) : control === "change" ? (
              <ChangeButton />
            ) : undefined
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
  const t = useTranslations("common");
  return (
    <Button variant="outline" size="sm" onClick={onClick} disabled={!onClick}>
      {t("change")}
    </Button>
  );
}

function CloseButton({ onClick }: { onClick: () => void }) {
  const t = useTranslations("common");
  return (
    <Button variant="ghost" size="sm" onClick={onClick}>
      {t("close")}
    </Button>
  );
}

function DnsMark({ dns }: { dns: PanelDns | null }) {
  const t = useTranslations("platform.access");
  if (dns?.status === "valid")
    return (
      <CheckCircle2
        aria-label={t("pointsHere")}
        className="size-4 shrink-0 text-success"
      />
    );
  if (dns?.status === "misconfigured" || dns?.status === "pending")
    return (
      <TriangleAlert
        aria-label={t("notPointingHere")}
        className="size-4 shrink-0 text-warning"
      />
    );
  return null;
}
