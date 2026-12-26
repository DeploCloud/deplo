"use client";

import * as React from "react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { InfoTip } from "@/components/ui/info-tip";
import { CopyButton } from "@/components/shared/copy-button";
import { RevealChip } from "@/components/shared/reveal-chip";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { useLastShown } from "@/components/shared/use-last-shown";
import type { InstalledExtension } from "@/lib/data/extension-packages";
import type { SettingChange } from "@/lib/data/extension-settings";
import { gqlAction } from "@/lib/graphql-client";
import type { ActionResult } from "@/lib/result";
import {
  missingSettings,
  settingChanges,
  SettingsFields,
  type SettingsDraft,
} from "./settings-fields";

/** The address of one webhook, to paste in the service that calls it; hidden while it is the secret. */
function WebhookAddress({
  webhook: { label, url, sync, public: isPublic },
}: {
  webhook: InstalledExtension["webhooks"][number];
}) {
  const t = useTranslations("platform.extensions.settings");
  const te = useTranslations("platform.extensions");
  const [revealed, setRevealed] = React.useState(false);
  return (
    <div className="space-y-2">
      <p className="flex items-center gap-1.5 text-sm font-medium">
        {label}
        {!isPublic && <InfoTip content={t("webhookInfo")} />}
        {sync && <Badge variant="secondary">{te("webhookSync")}</Badge>}
      </p>
      {isPublic ? (
        <>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 font-mono text-xs break-all text-muted-foreground">
              {url}
            </code>
            <CopyButton value={url} />
          </div>
          <p className="text-xs text-balance text-muted-foreground">
            {t("webhookPublic")}
          </p>
        </>
      ) : (
        <RevealChip
          placeholder={url.replace(/[^/]+$/, "••••••••••••")}
          placeholderClassName="text-muted-foreground/70"
          value={url}
          revealed={revealed}
          onToggle={() => setRevealed((r) => !r)}
          onCopy={async () => url}
          copyLabel={t("webhookCopy")}
          labels={{ reveal: t("webhookShow"), hide: t("webhookHide") }}
        />
      )}
    </div>
  );
}

/** Where staff let it send requests; shown while empty too, so it says where they are added. */
export function ApprovedAddresses({
  name,
  addresses,
}: {
  name: string;
  addresses: NonNullable<InstalledExtension["approvedDestinations"]>;
}) {
  const t = useTranslations("platform.extensions.settings");
  return (
    <div className="space-y-2">
      <p className="flex items-center gap-1.5 text-sm font-medium">
        {t("approved", { name })}
        {addresses.length > 0 && <InfoTip content={t("approvedInfo")} />}
      </p>
      {addresses.length === 0 ? (
        <p className="text-xs text-balance text-muted-foreground">
          {t("approvedNone", { name })}
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {addresses.map((d) => (
            <li key={d.origin} className="flex items-center gap-2 px-3 py-2">
              <code className="min-w-0 flex-1 font-mono text-xs break-all">
                {d.origin}
              </code>
              {d.private && (
                <Badge variant="secondary">{t("approvedPrivate")}</Badge>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export const saveSettings = (
  e: InstalledExtension,
  settings: SettingChange[],
) =>
  gqlAction(
    `mutation SetExtensionSettings($id: ID!, $settings: [ExtensionSettingInput!]!) { setExtensionSettings(id: $id, settings: $settings) { id } }`,
    { id: e.id, settings },
  );

/** What an extension reads and only a person writes; one value for the whole instance (architecture §9). */
export function ExtensionSettingsDialog({
  extension,
  onClose,
  onSave,
}: {
  extension: InstalledExtension | null;
  onClose: () => void;
  onSave: (
    e: InstalledExtension,
    changes: SettingChange[],
  ) => Promise<ActionResult<unknown>>;
}) {
  const t = useTranslations("platform.extensions.settings");
  const tc = useTranslations("common");
  const shown = useLastShown(extension);
  const [draft, setDraft] = React.useState<SettingsDraft>({});
  const changes = shown ? settingChanges(shown.settings, draft) : [];
  return (
    <ConfirmAction
      open={extension !== null}
      onOpenChange={(open) => {
        if (open) return;
        setDraft({});
        onClose();
      }}
      variant="default"
      title={shown ? t("title", { name: shown.name }) : ""}
      description={t("description")}
      confirmLabel={tc("save")}
      confirmDisabled={
        !shown ||
        changes.length === 0 ||
        missingSettings(shown.settings, draft).length > 0
      }
      successMessage={shown ? t("saved", { name: shown.name }) : undefined}
      extra={
        shown && (
          <div className="space-y-4">
            <SettingsFields
              settings={shown.settings}
              draft={draft}
              onChange={setDraft}
            />
            {shown.webhooks.map((w) => (
              <WebhookAddress key={w.id} webhook={w} />
            ))}
            {shown.approvedDestinations && (
              <ApprovedAddresses
                name={shown.name}
                addresses={shown.approvedDestinations}
              />
            )}
          </div>
        )
      }
      onConfirm={() => onSave(shown!, changes)}
    />
  );
}
