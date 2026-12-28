"use client";

import * as React from "react";
import { Globe } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Collapse } from "@/components/shared/collapse";
import type { PanelDns } from "@/lib/data/instance-settings/panel-address";
import type { InstanceSettings } from "@/lib/data/instance-settings/settings-store";
import { TileRow } from "./general-parts";
import { hostPart, PanelAddressItem } from "./panel-address-card";
import { PanelBackupAddressCard } from "./panel-backup-address-card";
import { PanelPreview } from "./panel-preview";
import { PanelTunnelCard } from "./panel-tunnel-card";
import { httpsProblem, usePanelHttps } from "./use-panel-https";

// Switches sit in the card as they are; a field to type in opens with Change.
export function PanelAccessCard({ settings }: { settings: InstanceSettings }) {
  const t = useTranslations("platform.access");
  const th = useTranslations("platform.https");
  const ta = useTranslations("platform.address");
  const cert = usePanelHttps();
  const [dns, setDns] = React.useState<PanelDns | null>(null);
  const problem = httpsProblem(cert);
  const elsewhere =
    !settings.panelTunnelHostname &&
    (dns?.status === "misconfigured" || dns?.status === "pending");

  return (
    <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
      <PanelPreview
        host={hostPart(settings.panelUrl)}
        secure={cert && !cert.unavailable ? problem === null : null}
      />
      <div className="mt-4">
        <Folding
          summary={(open) => (
            <TileRow
              icon={Globe}
              title={t("address")}
              info={ta("info")}
              docs="panel.address"
              control={<ChangeButton onClick={open} />}
              note={
                elsewhere ? t("notPointingHere") : problem ? th(problem) : null
              }
            />
          )}
          editor={(close) => (
            <PanelAddressItem
              settings={settings}
              cert={cert}
              onDns={setDns}
              control={<CloseButton onClick={close} />}
            />
          )}
        />
        <PanelBackupAddressCard settings={settings} cert={cert} />
        <PanelTunnelCard settings={settings} />
      </div>
    </div>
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
    // The padding inside the Collapse is the room a field's focus ring draws in.
    <div id={id} className="-mx-1">
      <Collapse open={!open} className="px-1">
        <div data-side="false">{summary(() => flip(true))}</div>
      </Collapse>
      <Collapse open={open} className="px-1 pb-1">
        <div data-side="true">{editor(() => flip(false))}</div>
      </Collapse>
    </div>
  );
}

function ChangeButton({ onClick }: { onClick: () => void }) {
  const t = useTranslations("common");
  return (
    <Button variant="outline" size="sm" onClick={onClick}>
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
