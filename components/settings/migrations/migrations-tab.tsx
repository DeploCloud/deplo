"use client";

import * as React from "react";
import { History } from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { SourceMoveStatus } from "@/lib/data/deplo-move/source";
import { MigrationWizard } from "@/components/settings/migrations/migration-wizard/wizard";
import { MigrationWizardSkeleton } from "@/components/settings/migrations/migration-wizard/wizard-skeleton";
import { MigrationsHistory } from "./migrations-history";
import type { ImportRun, ServerChoice, TargetTeam } from "./types";

export interface MigrationsTabData {
  teamId: string;
  targetTeams: TargetTeam[];
  servers: ServerChoice[];
  buildServers: ServerChoice[];
  runs: ImportRun[];
  resumable: ImportRun | null;
  sameMachineHost: string;
  canExposePorts: boolean;
  move: {
    source: SourceMoveStatus | null;
    // A move into this Deplo that has already started.
    activeTargetId: string | null;
    readiness: { ready: boolean; reason: string | null };
  };
}

export function MigrationsTab({
  data,
  openOutbound,
}: {
  data: MigrationsTabData;
  openOutbound: boolean;
}) {
  const { runs, move, ...wizard } = data;
  return (
    <div className="relative">
      {runs.length > 0 && (
        // The wizard's drawing is centred, so the corner is free from md up.
        <div className="mb-2 flex justify-end md:absolute md:top-0 md:right-0 md:z-10 md:mb-0">
          <PastMigrations runs={runs} />
        </div>
      )}
      <MigrationWizard
        {...wizard}
        isInstanceAdmin
        move={{ ...move, openOutbound }}
      />
    </div>
  );
}

function PastMigrations({ runs }: { runs: ImportRun[] }) {
  const t = useTranslations("migrations.past");
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <History className="size-4" />
        {t("title")}
        <Badge variant="secondary" className="tabular-nums">
          {runs.length}
        </Badge>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="md:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>{t("description")}</DialogDescription>
          </DialogHeader>
          <MigrationsHistory runs={runs} />
        </DialogContent>
      </Dialog>
    </>
  );
}

export function MigrationsTabSkeleton() {
  return <MigrationWizardSkeleton />;
}
