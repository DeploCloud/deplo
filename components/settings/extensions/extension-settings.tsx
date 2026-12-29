"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { InfoTip } from "@/components/ui/info-tip";
import { CopyButton } from "@/components/shared/copy-button";
import { RevealChip } from "@/components/shared/reveal-chip";
import { useSaveBarSection } from "@/components/shared/save-bar/save-bar";
import type { InstalledExtension } from "@/lib/data/extensions/packages";
import { gqlAction } from "@/lib/graphql-client";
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

/** What an extension reads and only a person writes; one value for the whole instance (architecture §9). */
export function ExtensionSettings({
  extension: e,
}: {
  extension: InstalledExtension;
}) {
  const t = useTranslations("platform.extensions.settings");
  const [draft, setDraft] = React.useState<SettingsDraft>({});
  // A saved draft stays on screen until the page reads the new values; what is typed meanwhile stays after.
  const [saved, setSaved] = React.useState<SettingsDraft | null>(null);
  const [seen, setSeen] = React.useState(e.settings);
  if (seen !== e.settings) {
    setSeen(e.settings);
    if (draft === saved) setDraft({});
  }
  const changes = draft === saved ? [] : settingChanges(e.settings, draft);
  const missing = missingSettings(e.settings, draft);
  useSaveBarSection({
    dirty: changes.length > 0,
    problem: missing.length > 0 ? missing.map((s) => s.label) : null,
    anchor: "extension-settings",
    save: async () => {
      const res = await gqlAction(
        `mutation SetExtensionSettings($id: ID!, $settings: [ExtensionSettingInput!]!) { setExtensionSettings(id: $id, settings: $settings) { id } }`,
        { id: e.id, settings: changes },
      );
      if (!res.ok) {
        toast.error(res.error);
        return false;
      }
      setSaved(draft);
      return true;
    },
    discard: () => setDraft({}),
  });
  return (
    <Card id="extension-settings" className="max-w-2xl space-y-4 p-4 sm:p-5">
      <p className="text-sm text-balance text-muted-foreground">
        {t("description")}
      </p>
      <SettingsFields settings={e.settings} draft={draft} onChange={setDraft} />
      {e.webhooks.map((w) => (
        <WebhookAddress key={w.id} webhook={w} />
      ))}
      {e.approvedDestinations && (
        <ApprovedAddresses name={e.name} addresses={e.approvedDestinations} />
      )}
    </Card>
  );
}
