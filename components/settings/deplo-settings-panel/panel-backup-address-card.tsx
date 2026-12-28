"use client";

import { LifeBuoy } from "lucide-react";
import { useTranslations } from "next-intl";

import { Switch } from "@/components/ui/switch";
import { TileRow } from "./general-parts";
import { ConfirmAction } from "@/components/shared/confirm-action";
import {
  useConfirmGate,
  useSavedDraft,
} from "@/components/shared/save-bar/save-bar";
import { DocsLink } from "@/components/ui/docs-link";
import { CopyButton } from "@/components/shared/copy-button";
import { gqlAction } from "@/lib/graphql-client";
import { tookDespiteRestart } from "@/lib/http/proxy-restart";
import type { InstanceSettings } from "@/lib/data/instance-settings/settings-store";
import { hostPart } from "./panel-address-card";
import type { PanelHttps } from "./use-panel-https";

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
  const t = useTranslations("platform.backupAddress");
  const ta = useTranslations("platform.access");
  const confirmOff = useConfirmGate();

  const url = backupAddress(settings, cert);
  const off = settings.panelFallbackDisabled;
  const isOwnAddress = !!url && url === settings.panelUrl;

  const draft = useSavedDraft(!off, {
    anchor: "panel-fallback-row",
    save: async (enabled) => {
      if (!enabled && !(await confirmOff.ask())) return null;
      const res = await gqlAction(
        `mutation SetPanelFallback($enabled: Boolean!) {
        setPanelFallback(enabled: $enabled) { panelFallbackDisabled }
      }`,
        { enabled },
      );
      const took = await tookDespiteRestart(res, async () => {
        const now = await gqlAction<{
          instanceSettings: { panelFallbackDisabled: boolean };
        }>(`{ instanceSettings { panelFallbackDisabled } }`);
        return (
          now.ok &&
          now.data?.instanceSettings.panelFallbackDisabled === !enabled
        );
      });
      return took ? { ok: true } : res;
    },
  });

  return (
    <TileRow
      id="panel-fallback-row"
      changed={draft.dirty}
      icon={LifeBuoy}
      title={ta("backupAddress")}
      htmlFor="panel-fallback"
      info={t("info")}
      docs="panel.backupAddress"
      note={!url ? t("noServer") : isOwnAddress ? t("ownAddress") : null}
      control={
        <>
          {url && !off && <CopyButton value={url} />}
          <Switch
            id="panel-fallback"
            checked={!!url && draft.value}
            disabled={!url || isOwnAddress}
            onCheckedChange={draft.set}
            aria-label={ta("backupAddress")}
          />
        </>
      }
    >
      <ConfirmAction
        {...confirmOff.confirmProps}
        title={t("confirmTitle")}
        description={t.rich("confirmBody", {
          host: hostPart(settings.panelUrl),
          strong: (c) => <strong>{c}</strong>,
        })}
        consequence={
          <>
            {t("consequence")} <DocsLink topic="panel.backupAddress" />
          </>
        }
        confirmLabel={t("confirm")}
      />
    </TileRow>
  );
}
