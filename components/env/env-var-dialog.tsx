"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Plus, Share2, ChevronLeft, Database } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Tabs,
  SegmentedTabsList,
  SegmentedTabsTrigger,
} from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { EnvVarEditForm } from "@/components/env/env-var-edit-form";
import { SlidingPanels } from "@/components/shared/sliding-panels";
import type {
  AppRef,
  ProjectRef,
} from "@/components/env/shared-var-wizard/types";
import { SharedVarWizardBody } from "@/components/env/shared-var-wizard/wizard-body";
import { DatabaseTab } from "@/components/env/database-tab";
import type { EnvVarDTO } from "@/lib/types/env";
import type { AppSharedVarDTO } from "@/lib/data/shared-vars/app-view";
import type { TeamEnvironment } from "@/lib/data/environments";
import { StandaloneTab } from "./env-standalone-tab";
import { SharedTab } from "./env-shared-tab";

export type LinkableSharedVar = Omit<AppSharedVarDTO, "value">;

export function EnvVarDialog({
  open,
  onOpenChange,
  appId,
  editing,
  existingKeys = [],
  appKeys = [],
  sharedVars,
  canCreateShared = false,
  apps = [],
  projects = [],
  environments = [],
  tab,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  appId: string;
  editing: EnvVarDTO | null;
  // Opened on Shared or Database: a variable typed by hand is added in the list instead.
  tab?: "shared" | "database";
  existingKeys?: string[];
  // Every key on the app, secrets included: a connection may replace any of them.
  appKeys?: string[];
  sharedVars?: LinkableSharedVar[];
  canCreateShared?: boolean;
  apps?: AppRef[];
  projects?: ProjectRef[];
  environments?: TeamEnvironment[];
}) {
  if (editing) {
    return (
      <EnvVarEditForm
        open={open}
        onOpenChange={onOpenChange}
        appId={appId}
        editing={editing}
      />
    );
  }
  return (
    <AddDialog
      open={open}
      onOpenChange={onOpenChange}
      appId={appId}
      existingKeys={existingKeys}
      appKeys={appKeys}
      sharedVars={sharedVars}
      canCreateShared={canCreateShared}
      apps={apps}
      projects={projects}
      environments={environments}
      tab={tab}
    />
  );
}

const ADD_TABS = ["standalone", "shared", "database"] as const;
type AddTab = (typeof ADD_TABS)[number];

const ADD_PANELS = [...ADD_TABS, "new-shared"] as const;
type AddPanel = (typeof ADD_PANELS)[number];

const PANEL_LABEL = {
  standalone: "fields.standalone",
  shared: "fields.shared",
  database: "fields.database",
  "new-shared": "fields.newShared",
} as const satisfies Record<AddPanel, string>;

function AddDialog({
  open,
  onOpenChange,
  appId,
  existingKeys,
  appKeys,
  sharedVars,
  canCreateShared,
  apps,
  projects,
  environments,
  tab: firstTab,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  appId: string;
  existingKeys: string[];
  appKeys: string[];
  sharedVars?: LinkableSharedVar[];
  canCreateShared: boolean;
  apps: AppRef[];
  projects: ProjectRef[];
  environments: TeamEnvironment[];
  tab?: "shared" | "database";
}) {
  const t = useTranslations("env");
  const [tab, setTab] = React.useState<AddTab>(firstTab ?? "standalone");
  const [creating, setCreating] = React.useState(false);
  const panel: AddPanel = creating ? "new-shared" : tab;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        selfManaged
        className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl"
      >
        <DialogHeader className="px-6 pt-6 pb-4">
          <DialogTitle>{t("dialog.title")}</DialogTitle>
          <DialogDescription>
            {firstTab ? t("dialog.linkDescription") : t("dialog.description")}
          </DialogDescription>
        </DialogHeader>

        <Tabs
          value={tab}
          onValueChange={(v) => setTab(v as AddTab)}
          className="flex min-h-0 flex-col"
        >
          <div className="border-b border-border px-6 pb-4">
            {creating ? (
              <Button
                variant="ghost"
                size="sm"
                className="-ml-2 h-9 text-muted-foreground hover:text-foreground"
                onClick={() => setCreating(false)}
              >
                <ChevronLeft className="size-4" />
                {t("dialog.sharedVariables")}
              </Button>
            ) : (
              <SegmentedTabsList>
                {!firstTab && (
                  <SegmentedTabsTrigger value="standalone">
                    <Plus />
                    {t("fields.standalone")}
                  </SegmentedTabsTrigger>
                )}
                <SegmentedTabsTrigger value="shared">
                  <Share2 />
                  {t("fields.shared")}
                </SegmentedTabsTrigger>
                <SegmentedTabsTrigger value="database">
                  <Database />
                  {t("fields.database")}
                </SegmentedTabsTrigger>
              </SegmentedTabsList>
            )}
          </div>

          <SlidingPanels
            panels={ADD_PANELS}
            current={panel}
            labelFor={(p) => t(PANEL_LABEL[p])}
            render={(p) =>
              p === "standalone" ? (
                <StandaloneTab
                  appId={appId}
                  existingKeys={existingKeys}
                  onDone={() => onOpenChange(false)}
                />
              ) : p === "shared" ? (
                <SharedTab
                  appId={appId}
                  sharedVars={sharedVars}
                  active={panel === "shared"}
                  canCreate={canCreateShared}
                  onCreate={() => setCreating(true)}
                  onClose={() => onOpenChange(false)}
                />
              ) : p === "database" ? (
                <DatabaseTab
                  appId={appId}
                  appKeys={appKeys}
                  active={panel === "database"}
                  onDone={() => onOpenChange(false)}
                />
              ) : (
                canCreateShared && (
                  <SharedVarWizardBody
                    nested
                    editing={null}
                    apps={apps}
                    projects={projects}
                    environments={environments}
                    defaultAppIds={[appId]}
                    onOpenChange={setCreating}
                  />
                )
              )
            }
          />
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
