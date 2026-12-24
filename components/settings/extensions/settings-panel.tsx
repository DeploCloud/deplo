"use client";

import * as React from "react";
import { useTranslations } from "next-intl";

import { SettingCard } from "@/components/settings/deplo-settings-panel/setting-item";
import { PageHeader } from "@/components/shared/page-header";
import type { InstalledExtension } from "@/lib/data/extension-packages";
import { useRouter } from "@/lib/nav";
import { ExtensionRow, SKELETON } from "./extension-list";
import { ExtensionSettingsDialog, saveSettings } from "./settings-dialog";

function Panel({ children }: { children: React.ReactNode }) {
  const t = useTranslations("platform.extensions");
  const nav = useTranslations("shell.nav");
  return (
    <div className="space-y-3">
      <PageHeader
        title={nav("label.extensions")}
        description={nav("tip.extensionSettings")}
      />
      <SettingCard title={t("title")}>{children}</SettingCard>
    </div>
  );
}

/** The extensions whose settings an instance admin let this person change, and nothing else of them. */
export function ExtensionSettingsPanel({
  extensions,
}: {
  extensions: InstalledExtension[];
}) {
  const router = useRouter();
  const [editing, setEditing] = React.useState<InstalledExtension | null>(null);
  return (
    <>
      <Panel>
        {extensions.map((e) => (
          <ExtensionRow
            key={e.id}
            extension={e}
            onSettings={() => setEditing(e)}
          />
        ))}
      </Panel>
      <ExtensionSettingsDialog
        extension={editing}
        onClose={() => setEditing(null)}
        onSave={async (e, changes) => {
          const res = await saveSettings(e, changes);
          if (res.ok) router.refresh();
          return res;
        }}
      />
    </>
  );
}

export function ExtensionSettingsSkeleton() {
  return (
    <Panel>
      {SKELETON.map((e) => (
        <ExtensionRow key={e.id} extension={e} loading />
      ))}
    </Panel>
  );
}
