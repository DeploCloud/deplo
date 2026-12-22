"use client";

import * as React from "react";
import { useTranslations } from "next-intl";

import { ConfirmAction } from "@/components/shared/confirm-action";
import { useLastShown } from "@/components/shared/use-last-shown";
import type { InstalledExtension } from "@/lib/data/extension-packages";
import type { SettingChange } from "@/lib/data/extension-settings";
import type { ActionResult } from "@/lib/result";
import {
  missingSettings,
  settingChanges,
  SettingsFields,
  type SettingsDraft,
} from "./settings-fields";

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
          <SettingsFields
            settings={shown.settings}
            draft={draft}
            onChange={setDraft}
          />
        )
      }
      onConfirm={() => onSave(shown!, changes)}
    />
  );
}
