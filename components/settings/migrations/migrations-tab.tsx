"use client";

import * as React from "react";
import { History } from "lucide-react";

import { SettingsSection } from "@/components/apps/settings/settings-shared";
import { BetaChip } from "@/components/shared/beta-chip";
import { DocsLink } from "@/components/ui/docs-link";
import type { SourceMoveStatus } from "@/lib/data/deplo-move/source";
import {
  MigrationWizard,
  MigrationWizardSkeleton,
} from "./migration-wizard/wizard";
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
    <div className="space-y-8">
      <div className="space-y-3">
        <Intro />
        <MigrationWizard
          {...wizard}
          isInstanceAdmin
          move={{ ...move, openOutbound }}
        />
      </div>
      {runs.length > 0 && (
        <section className="space-y-3">
          <SettingsSection icon={History} title="Past migrations" />
          <MigrationsHistory runs={runs} />
        </section>
      )}
    </div>
  );
}

function Intro() {
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
      <BetaChip />
      Bring another Deplo or another panel here.
      <DocsLink topic="migration.dokploy" />
    </p>
  );
}

export function MigrationsTabSkeleton() {
  return (
    <div className="space-y-3">
      <Intro />
      <MigrationWizardSkeleton />
    </div>
  );
}
