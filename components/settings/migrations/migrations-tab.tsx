"use client";

import * as React from "react";
import { History } from "lucide-react";

import { SettingsSection } from "@/components/apps/settings/settings-shared";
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
      <MigrationWizard
        {...wizard}
        isInstanceAdmin
        move={{ ...move, openOutbound }}
      />
      {runs.length > 0 && (
        <section className="space-y-3">
          <SettingsSection icon={History} title="Past migrations" />
          <MigrationsHistory runs={runs} />
        </section>
      )}
    </div>
  );
}

export function MigrationsTabSkeleton() {
  return <MigrationWizardSkeleton />;
}
