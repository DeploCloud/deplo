"use client";

import * as React from "react";
import { LifeBuoy } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { SettingItem } from "./setting-item";
import { ConfirmAction } from "@/components/shared/confirm-action";
import {
  useConfirmGate,
  useSavedDraft,
} from "@/components/shared/save-bar/save-bar";
import { DocsLink } from "@/components/ui/docs-link";
import { RevealChip } from "@/components/shared/reveal-chip";
import { gqlAction } from "@/lib/graphql-client";
import type { InstanceSettings } from "@/lib/data/instance-settings/settings-store";
import { hostPart } from "./panel-address-card";
import type { PanelHttps } from "./panel-http-card";

// What Traefik routes today, not what Deplo would mint now: an older install is on its own zone.
export const backupAddress = (s: InstanceSettings, cert: PanelHttps | null) =>
  cert?.fallbackDomain ? `https://${cert.fallbackDomain}` : s.panelFallbackUrl;

export function PanelBackupAddressCard({
  settings,
  cert,
}: {
  settings: InstanceSettings;
  cert: PanelHttps | null;
}) {
  const [revealed, setRevealed] = React.useState(false);
  const confirmOff = useConfirmGate();

  const url = backupAddress(settings, cert);
  const off = settings.panelFallbackDisabled;
  const isOwnAddress = !!url && url === settings.panelUrl;

  const draft = useSavedDraft(!off, {
    anchor: "panel-fallback-row",
    save: async (enabled) => {
      if (!enabled && !(await confirmOff.ask())) return null;
      return gqlAction(
        `mutation SetPanelFallback($enabled: Boolean!) {
        setPanelFallback(enabled: $enabled) { panelFallbackDisabled }
      }`,
        { enabled },
      );
    },
  });

  return (
    <SettingItem
      id="panel-fallback-row"
      changed={draft.dirty}
      icon={LifeBuoy}
      title="Backup address"
      htmlFor="panel-fallback"
      info="The generated address that answers when your domain does not. Without it, recovering a panel whose domain broke means a command on the server, over SSH."
      docs="panel.backupAddress"
      badge={url && <Badge variant="muted">{off ? "Off" : "On"}</Badge>}
      description={
        !url
          ? "Add this server under Settings, Servers and Deplo generates one."
          : isOwnAddress
            ? "This is the panel's own address right now. Give it a domain first."
            : off
              ? "It routes nowhere. Your domain is the only way to the panel."
              : "It resolves to this server, so it answers with no DNS to set up."
      }
      control={
        <Switch
          id="panel-fallback"
          checked={!!url && draft.value}
          disabled={!url || isOwnAddress}
          onCheckedChange={draft.set}
          aria-label="Backup address"
        />
      }
    >
      {url && (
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
      )}
      <ConfirmAction
        {...confirmOff.confirmProps}
        title="Turn the backup address off?"
        description={
          <>
            The panel answers at{" "}
            <strong>{hostPart(settings.panelUrl)} and nowhere else</strong>.
          </>
        }
        consequence={
          <>
            If that domain, its DNS or its certificate breaks, the way back in
            is a command on the server, over SSH.{" "}
            <DocsLink topic="panel.backupAddress" />
          </>
        }
        confirmLabel="Turn it off"
      />
    </SettingItem>
  );
}
