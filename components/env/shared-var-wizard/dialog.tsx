"use client";

import { useTranslations } from "next-intl";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { SharedVarDTO } from "@/lib/data/shared-vars/team-view";
import type { TeamEnvironment } from "@/lib/data/environments";
import type { AppRef, ProjectRef } from "./types";
import { SharedVarWizardBody } from "./wizard-body";

export function SharedVarDialog({
  open,
  onOpenChange,
  editing,
  apps,
  projects,
  environments,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  editing: SharedVarDTO | null;
  apps: AppRef[];
  projects: ProjectRef[];
  environments: TeamEnvironment[];
}) {
  const t = useTranslations("env");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        selfManaged
        className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl"
      >
        <DialogHeader className="px-6 pt-6 pb-4">
          <DialogTitle>
            {editing ? t("fields.editShared") : t("wizard.newTitle")}
          </DialogTitle>
          <DialogDescription>
            {editing ? t("wizard.editDescription") : t("wizard.newDescription")}
          </DialogDescription>
        </DialogHeader>
        <SharedVarWizardBody
          editing={editing}
          apps={apps}
          projects={projects}
          environments={environments}
          onOpenChange={onOpenChange}
        />
      </DialogContent>
    </Dialog>
  );
}
